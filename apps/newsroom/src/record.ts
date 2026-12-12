import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckResult } from './checks.js';
import type { PromptStep } from './prompts.js';

/**
 * One model step, as JSONL under `NEWSROOM_RECORD_DIR`. `input` is exactly what
 * the frame was given (extracted text, never raw HTML), so a trace replays with
 * no network — the corpus prompt optimization (Phase 6) grades against.
 */
export interface StepTrace {
  runId: string;
  step: PromptStep;
  promptId: string;
  model: string;
  input: unknown;
  parsed: unknown;
  error: string | null;
  checks: CheckResult[];
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
}

export interface Recorder {
  record(trace: StepTrace): Promise<void>;
}

export function createRecorder(dir: string | undefined): Recorder {
  if (!dir) return { record: async () => {} };
  let ready: Promise<unknown> | null = null;
  return {
    async record(trace) {
      ready ??= mkdir(dir, { recursive: true });
      await ready;
      await appendFile(join(dir, `${trace.runId}.jsonl`), `${JSON.stringify(trace)}\n`);
    },
  };
}
