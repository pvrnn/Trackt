import type { LlmClient } from '@trackt/llm';
import type { CatalogAdmin } from './catalog-admin-client.js';
import type { NewsroomEnv } from './env.js';
import type { PromptSet } from './prompts.js';
import type { Recorder } from './record.js';
import type { Web } from './web.js';

export interface Log {
  debug(obj: object, msg?: string): void;
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export type RunConfig = Pick<
  NewsroomEnv,
  | 'traceContent'
  | 'dryRun'
  | 'autoPublish'
  | 'followUpDays'
  | 'updateWorks'
  | 'maxStoriesPerRun'
  | 'minImportance'
  | 'maxItemAgeDays'
  | 'steamIntervalHours'
  | 'steamMinRatingCount'
  | 'steamFromYear'
>;

/** Everything one run touches. Tests build this from fakes; nothing reaches for a global. */
export interface RunContext {
  config: RunConfig;
  admin: CatalogAdmin;
  web: Web;
  llm: LlmClient;
  model: string;
  prompts: PromptSet;
  recorder: Recorder;
  log: Log;
  now: () => Date;
  runId: string;
}
