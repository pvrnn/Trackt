import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { z } from 'zod';
import type { CheckResult } from '../checks.js';
import type { RunContext } from '../context.js';
import type { PromptStep } from '../prompts.js';
import { WORKFLOW_NAME } from '../telemetry.js';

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
export function callStep<T>(
  ctx: RunContext,
  usage: Usage,
  call: StepCall<T>,
): Promise<{ value: T; checks: CheckResult[] }> {
  return trace.getTracer('@trackt/newsroom').startActiveSpan(
    `${call.step}.task`,
    {
      attributes: {
        'traceloop.span.kind': 'task',
        'traceloop.workflow.name': WORKFLOW_NAME,
        'traceloop.entity.name': call.step,
        'traceloop.association.properties.run_id': ctx.runId,
        'newsroom.retry': call.feedback !== undefined,
      },
    },
    async (span) => {
      try {
        const result = await callStepUntraced(ctx, usage, call);
        const failed = result.checks.filter((check) => !check.ok).map((check) => check.name);
        if (failed.length > 0) span.setAttribute('newsroom.failed_checks', failed);
        return result;
      } catch (error) {
        span.recordException(error as Error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

async function callStepUntraced<T>(
  ctx: RunContext,
  usage: Usage,
  call: StepCall<T>,
): Promise<{ value: T; checks: CheckResult[] }> {
  const bundle = ctx.prompts.resolve(call.step, ctx.model);
  trace.getActiveSpan()?.setAttribute('traceloop.entity.version', bundle.id);
  const started = Date.now();
  const system = `${bundle.instruction.trim()}\n\n${call.frame.trim()}`;
  const user = `${JSON.stringify(call.input, null, 2)}${call.feedback ? `\n\n${call.feedback}` : ''}`;
  try {
    const result = await ctx.llm.completeJson({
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
    ctx.log.info(
      {
        step: call.step,
        promptId: bundle.id,
        model: result.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        latencyMs: Date.now() - started,
        retry: call.feedback !== undefined,
        failedChecks: checks.filter((check) => !check.ok).map((check) => check.name),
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
