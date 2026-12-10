import { SpanKind, SpanStatusCode, trace, type Span } from '@opentelemetry/api';
import { z } from 'zod';
import { isStrictCompatible, toJsonSchema } from './json-schema.js';
import { LlmError } from './types.js';
import type { LlmClient, LlmJsonMode, LlmJsonRequest, LlmRequest, LlmResult } from './types.js';

export interface OpenAiCompatibleClientOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  jsonMode?: LlmJsonMode;
  extraBody?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  /** Base backoff delay for 429/5xx retries; overridable so tests don't sleep for real. */
  retryBaseDelayMs?: number;
  /** Put prompts and completions on the call's span, as OpenLLMetry does by default. */
  traceContent?: boolean;
}

interface ChatResult {
  content: string | null | undefined;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  truncated: boolean;
  finishReason: string | null | undefined;
}

interface JsonModeExtras {
  responseFormat?: Record<string, unknown>;
  promptSuffix?: string;
}

const ChatCompletionResponseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          // Reasoning models (Mistral's among them) answer with parts: drop `thinking`, keep `text`.
          content: z
            .union([
              z.string(),
              z.array(z.object({ type: z.string(), text: z.string().optional() })),
            ])
            .nullable()
            .optional()
            .transform((content) => {
              if (!Array.isArray(content)) return content;
              const text = content
                .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
                .join('');
              return text === '' ? null : text;
            }),
        }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
    })
    .optional(),
});

type ResolvedJsonMode = Exclude<LlmJsonMode, 'auto'>;

const JSON_MODE_LADDER: readonly ResolvedJsonMode[] = ['json_schema', 'json_object', 'prompt'];
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
/** How a provider answers a `response_format` it does not support; anything else is a real failure. */
const MODE_REJECTED_STATUSES = new Set([400, 422]);
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 8000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const tracer = trace.getTracer('@trackt/llm');
/** `gen_ai.provider.name` values for the endpoints we know; any other is named by its host. */
const PROVIDER_BY_HOST: Record<string, string> = {
  'api.mistral.ai': 'mistral_ai',
  'api.openai.com': 'openai',
  'api.deepseek.com': 'deepseek',
  'api.anthropic.com': 'anthropic',
};

/**
 * The one adapter that reaches every OpenAI-compatible endpoint — Qwen, Kimi,
 * DeepSeek, OpenRouter, a local Ollama/vLLM, OpenAI, Anthropic's compatible
 * endpoint — by changing config, never code (news-and-newsroom-plan.md Phase 0).
 */
export class OpenAiCompatibleClient implements LlmClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly model: string;
  private readonly maxOutputTokens: number;
  private readonly timeoutMs: number;
  private readonly jsonMode: LlmJsonMode;
  private readonly extraBody: Record<string, unknown>;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly traceContent: boolean;
  private readonly host: string;
  /** Cached once `jsonMode: 'auto'` finds a mode the provider accepts. */
  private resolvedJsonMode?: ResolvedJsonMode;

  constructor(options: OpenAiCompatibleClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.jsonMode = options.jsonMode ?? 'auto';
    this.extraBody = options.extraBody ?? {};
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
    this.traceContent = options.traceContent ?? true;
    this.host = hostOf(this.baseUrl);
  }

  async complete(req: LlmRequest): Promise<LlmResult<string>> {
    const result = await this.chat(req, {});
    if (result.content === null || result.content === undefined) {
      throw new LlmError('openai-compatible', 'response contained no content');
    }
    return { value: result.content, usage: result.usage, model: result.model };
  }

  async completeJson<T>(req: LlmJsonRequest<T>): Promise<LlmResult<T>> {
    const modesToTry: readonly ResolvedJsonMode[] =
      this.jsonMode !== 'auto'
        ? [this.jsonMode]
        : this.resolvedJsonMode
          ? [this.resolvedJsonMode]
          : JSON_MODE_LADDER;

    for (const [index, mode] of modesToTry.entries()) {
      let raw: ChatResult;
      try {
        raw = await this.chat(req, this.buildJsonModeExtras(mode, req));
      } catch (error) {
        // Only a probe that the provider rejected moves down the ladder: an auth failure or a
        // timeout would fail every rung the same way, and hide its own status behind the ladder.
        const isLastRung = index === modesToTry.length - 1;
        if (isLastRung || !isModeRejection(error)) throw error;
        continue;
      }

      if (this.jsonMode === 'auto') this.resolvedJsonMode = mode;
      return this.parseJsonWithRepair(req, raw, mode);
    }
    throw new LlmError('openai-compatible', 'no JSON mode to try');
  }

  private buildJsonModeExtras<T>(mode: ResolvedJsonMode, req: LlmJsonRequest<T>): JsonModeExtras {
    const jsonSchema = toJsonSchema(req.schema, req.schemaName);
    if (mode === 'json_schema') {
      return {
        responseFormat: {
          type: 'json_schema',
          json_schema: {
            name: req.schemaName,
            schema: jsonSchema,
            strict: isStrictCompatible(jsonSchema),
          },
        },
      };
    }
    if (mode === 'json_object') {
      return {
        responseFormat: { type: 'json_object' },
        promptSuffix: `\n\nRespond with a single JSON object matching this schema, and nothing else:\n${JSON.stringify(jsonSchema)}`,
      };
    }
    return {
      promptSuffix: `\n\nRespond with a single JSON object matching this schema, and nothing else. Do not wrap it in a code fence.\n${JSON.stringify(jsonSchema)}`,
    };
  }

  /** Parses `raw` against `req.schema`, allowing exactly one repair round trip. */
  private async parseJsonWithRepair<T>(
    req: LlmJsonRequest<T>,
    raw: ChatResult,
    mode: ResolvedJsonMode,
  ): Promise<LlmResult<T>> {
    const attempt = (text: string): { ok: true; value: T } | { ok: false; error: string } => {
      let candidate: unknown;
      try {
        candidate = parseJsonLenient(text);
      } catch (error) {
        return { ok: false, error: `invalid JSON: ${(error as Error).message}` };
      }
      const result = req.schema.safeParse(candidate);
      return result.success
        ? { ok: true, value: result.data }
        : { ok: false, error: result.error.message };
    };
    const truncationError = (): LlmError =>
      new LlmError(
        'openai-compatible',
        `response for schema "${req.schemaName}" was cut off at max_tokens (${req.maxOutputTokens ?? this.maxOutputTokens}); raise maxOutputTokens`,
      );

    const rawContent = raw.content ?? '';
    const first = attempt(rawContent);
    if (first.ok) return { value: first.value, usage: raw.usage, model: raw.model };
    // A repair has the same budget, so a truncated answer would only be truncated again.
    if (raw.truncated) throw truncationError();

    const repaired = await this.chat(
      {
        system: req.system,
        user: `${req.user}\n\nYour previous response was invalid: ${first.error}\n\nPrevious response:\n${rawContent}\n\nReply again with only the corrected JSON, matching the schema.`,
        maxOutputTokens: req.maxOutputTokens,
        extraBody: req.extraBody,
      },
      this.buildJsonModeExtras(mode, req),
    );
    const usage = {
      inputTokens: raw.usage.inputTokens + repaired.usage.inputTokens,
      outputTokens: raw.usage.outputTokens + repaired.usage.outputTokens,
    };
    const second = attempt(repaired.content ?? '');
    if (second.ok) return { value: second.value, usage, model: repaired.model };
    if (repaired.truncated) throw truncationError();

    throw new LlmError(
      'openai-compatible',
      `response did not match schema "${req.schemaName}" after one repair attempt: ${second.error}`,
    );
  }

  /** One `chat <model>` span per request, in OpenLLMetry's `gen_ai.*` shape. */
  private chat(req: LlmRequest, jsonExtras: JsonModeExtras): Promise<ChatResult> {
    return tracer.startActiveSpan(
      `chat ${this.model}`,
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'gen_ai.operation.name': 'chat',
          'gen_ai.provider.name': PROVIDER_BY_HOST[this.host] ?? this.host,
          'gen_ai.request.model': this.model,
          'gen_ai.request.max_tokens': req.maxOutputTokens ?? this.maxOutputTokens,
          'server.address': this.host,
        },
      },
      async (span) => {
        try {
          const result = await this.chatUntraced(req, jsonExtras, span);
          span.setAttributes({
            'gen_ai.response.model': result.model,
            'gen_ai.usage.input_tokens': result.usage.inputTokens,
            'gen_ai.usage.output_tokens': result.usage.outputTokens,
            'gen_ai.usage.total_tokens': result.usage.inputTokens + result.usage.outputTokens,
            ...(result.finishReason
              ? { 'gen_ai.response.finish_reasons': [result.finishReason] }
              : {}),
          });
          if (this.traceContent) {
            span.setAttribute(
              'gen_ai.output_messages',
              JSON.stringify([
                {
                  role: 'assistant',
                  finish_reason: result.finishReason ?? undefined,
                  parts: [{ type: 'text', content: result.content ?? '' }],
                },
              ]),
            );
          }
          return result;
        } catch (error) {
          span.recordException(error as Error);
          span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).message });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  private async chatUntraced(
    req: LlmRequest,
    jsonExtras: JsonModeExtras,
    span: Span,
  ): Promise<ChatResult> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user + (jsonExtras.promptSuffix ?? '') },
      ],
      max_tokens: req.maxOutputTokens ?? this.maxOutputTokens,
      stream: false,
      ...this.extraBody,
      ...(req.extraBody ?? {}),
      ...(jsonExtras.responseFormat ? { response_format: jsonExtras.responseFormat } : {}),
    };
    if (this.traceContent) {
      span.setAttribute(
        'gen_ai.input_messages',
        JSON.stringify(
          (body.messages as { role: string; content: string }[]).map((message) => ({
            role: message.role,
            parts: [{ type: 'text', content: message.content }],
          })),
        ),
      );
    }

    const json = await this.postWithRetry(body);
    const parsed = ChatCompletionResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new LlmError(
        'openai-compatible',
        `malformed response envelope: ${parsed.error.message}`,
      );
    }
    const choice = parsed.data.choices[0];
    return {
      content: choice?.message.content,
      usage: {
        inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
        outputTokens: parsed.data.usage?.completion_tokens ?? 0,
      },
      model: parsed.data.model ?? this.model,
      truncated: choice?.finish_reason === 'length',
      finishReason: choice?.finish_reason,
    };
  }

  private async postWithRetry(body: Record<string, unknown>): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        throw new LlmError(
          'openai-compatible',
          (error as Error).name === 'TimeoutError'
            ? `request timed out after ${this.timeoutMs}ms`
            : `request failed: ${(error as Error).message}`,
          undefined,
          error,
        );
      }

      if (response.ok) return response.json();

      if (RETRYABLE_STATUSES.has(response.status) && attempt < this.maxRetries) {
        await sleep(this.retryBaseDelayMs * 2 ** attempt);
        continue;
      }

      const text = await response.text().catch(() => '');
      throw new LlmError(
        'openai-compatible',
        `POST /chat/completions → ${response.status}${text ? `: ${text}` : ''}`,
        response.status,
      );
    }
  }
}

function isModeRejection(error: unknown): boolean {
  return (
    error instanceof LlmError &&
    error.status !== undefined &&
    MODE_REJECTED_STATUSES.has(error.status)
  );
}

/**
 * Reasoning models served through OpenAI-compatible endpoints (DeepSeek-R1, Qwen3 on Ollama)
 * put a `<think>` block before the answer, and prompt-mode models often wrap it in prose or
 * a fence; all three are peeled off before the JSON is parsed.
 */
function parseJsonLenient(text: string): unknown {
  const unthought = text.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim();
  const candidate = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(unthought)?.[1] ?? unthought;
  try {
    return JSON.parse(candidate);
  } catch (error) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    const isWrapped = start !== -1 && end > start && (start > 0 || end < candidate.length - 1);
    if (!isWrapped) throw error;
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {
      throw error;
    }
  }
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return 'unknown';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
