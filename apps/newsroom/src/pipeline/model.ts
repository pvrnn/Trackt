import { SpanKind, type Span } from '@opentelemetry/api';
import { traced } from '../telemetry.js';
import type { z } from 'zod';
import type { CheckResult } from '../checks.js';
import type { RunContext } from '../context.js';
import type { PromptStep, PromptBundle } from '../prompts.js';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export function emptyUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, calls: 0 };
}

export interface StepCall<T> {
  step: PromptStep;
  /** House rules and output contract; fixed per step, never machine-rewritten. */
  frame: string;
  input: unknown;
  schema: z.ZodType<T>;
  schemaName: string;
  maxOutputTokens?: number;
  /** Appended to the user message on a retry, e.g. the checks a draft failed. */
  feedback?: string;
  checks?: (value: T) => CheckResult[];
}

/**
 * One bounded model step: the resolved instruction bundle plus the frame as the
 * system prompt, the input as JSON, the result parsed by `schema`, and a trace
 * recorded either way.
 */
export async function callStep<T>(
  ctx: RunContext,
  usage: Usage,
  call: StepCall<T>,
): Promise<{ value: T; checks: CheckResult[] }> {
  const bundle = ctx.prompts.resolve(call.step, ctx.model);
  return traced(
    ctx.runId,
    `chat ${ctx.model}`,
    {
      'gen_ai.operation.name': 'chat',
      'gen_ai.request.model': ctx.model,
      'newsroom.step': call.step,
      'newsroom.prompt.id': bundle.id,
      'newsroom.retry': call.feedback !== undefined,
    },
    (span) => execute(ctx, usage, call, bundle, span),
    SpanKind.CLIENT,
  );
}

async function execute<T>(
  ctx: RunContext,
  usage: Usage,
  call: StepCall<T>,
  bundle: PromptBundle,
  span: Span,
) {
  const started = Date.now();
  const system = `${bundle.instruction.trim()}\n\n${call.frame.trim()}`;
  const user = `${JSON.stringify(call.input, null, 2)}${call.feedback ? `\n\n${call.feedback}` : ''}`;
  try {
    const capture = ctx.config.traceContent && span.isRecording();
    if (capture) {
      span.setAttributes({
        'newsroom.content.system': system,
        'newsroom.content.input': user,
        'newsroom.content.retry_instructions': call.feedback,
      });
    }
    const result = await ctx.llm.completeJson({
      onCompletion: capture
        ? ({ user, output, repair }) => {
            const prefix = repair ? 'newsroom.content.repair' : 'newsroom.content';
            span.setAttribute(prefix + '.input', user);
            span.setAttribute(prefix + '.output', output);
          }
        : undefined,
      system,
      user,
      schema: call.schema,
      schemaName: call.schemaName,
      ...(call.maxOutputTokens ? { maxOutputTokens: call.maxOutputTokens } : {}),
    });
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    usage.calls += 1;
    const checks = call.checks?.(result.value) ?? [];
    if (capture && checks.length) {
      span.setAttribute('newsroom.content.checks', JSON.stringify(checks, null, 2));
    }
    const failedChecks = checks.filter((check) => !check.ok).map((check) => check.name);
    span.setAttributes({
      'gen_ai.response.model': result.model,
      'gen_ai.usage.input_tokens': result.usage.inputTokens,
      'gen_ai.usage.output_tokens': result.usage.outputTokens,
      'newsroom.failed_checks': failedChecks,
    });
    ctx.log.info(
      {
        step: call.step,
        promptId: bundle.id,
        model: result.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        latencyMs: Date.now() - started,
        retry: call.feedback !== undefined,
        failedChecks,
      },
      'model call',
    );
    await ctx.recorder.record({
      runId: ctx.runId,
      step: call.step,
      promptId: bundle.id,
      model: result.model,
      input: call.feedback ? { input: call.input, feedback: call.feedback } : call.input,
      parsed: result.value,
      error: null,
      checks,
      usage: result.usage,
      latencyMs: Date.now() - started,
    });
    return { value: result.value, checks };
  } catch (error) {
    usage.calls += 1;
    ctx.log.warn(
      { step: call.step, promptId: bundle.id, latencyMs: Date.now() - started, err: String(error) },
      'model call failed',
    );
    await ctx.recorder.record({
      runId: ctx.runId,
      step: call.step,
      promptId: bundle.id,
      model: ctx.model,
      input: call.input,
      parsed: null,
      error: String(error),
      checks: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      latencyMs: Date.now() - started,
    });
    throw error;
  }
}
