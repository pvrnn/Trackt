import { openCodeDeepSeek } from '@trackt/shared';
import { z } from 'zod';
import { loadLlmEnv, type LlmEnv } from '@trackt/llm';

const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .default(fallback ? 'true' : 'false')
    .transform((value) => (value === '' ? fallback : value === 'true' || value === '1'));

/**
 * The killswitch, `NEWSROOM_ENABLED=false`. Read on its own, before the rest of the
 * configuration is validated, so it stops the agent even when that is broken.
 */
export function newsroomEnabled(source: Record<string, string | undefined> = process.env): boolean {
  const parsed = flag(true).safeParse(source.NEWSROOM_ENABLED);
  return parsed.success ? parsed.data : true;
}

const RawNewsroomEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  CATALOG_URL: z.url().default('http://localhost:3002'),
  CATALOG_ADMIN_TOKEN: z.string().min(16, 'must be at least 16 characters'),
  NEWSROOM_DRY_RUN: flag(false),
  /** Publish what passes the checks; off, everything is filed as a draft for review. */
  NEWSROOM_AUTO_PUBLISH: flag(true),
  /** A story about a work an article covered this recently may update that article. 0: never. */
  NEWSROOM_FOLLOW_UP_DAYS: z.coerce.number().min(0).default(3),
  /** Apply status changes and release dates the sources state to the catalog's works. */
  NEWSROOM_UPDATE_WORKS: flag(true),
  NEWSROOM_MAX_STORIES_PER_RUN: z.coerce.number().int().positive().default(10),
  /** Stories the cluster step rates below this (1–5) are filed as skipped, never written. */
  NEWSROOM_MIN_IMPORTANCE: z.coerce.number().int().min(1).max(5).default(4),
  /** Entries older than this are filed as skipped, never written up. */
  NEWSROOM_MAX_ITEM_AGE_DAYS: z.coerce.number().positive().default(7),
  NEWSROOM_STEAM_INTERVAL_HOURS: z.coerce.number().positive().default(6),
  NEWSROOM_STEAM_MIN_RATING_COUNT: z.coerce.number().int().min(0).default(500),
  /** Games released this year or later are watched whatever their rating count. */
  NEWSROOM_STEAM_FROM_YEAR: z.coerce.number().int().min(1970).optional(),
  NEWSROOM_TRACE_CONTENT: flag(false),
  NEWSROOM_RECORD_DIR: z.string().optional(),
  /** Unset: run once and exit, for an outside scheduler. Set: run in a loop. */
  NEWSROOM_INTERVAL_MINUTES: z.coerce.number().positive().optional(),
  NEWSROOM_USER_AGENT: z.string().min(1).default('TracktNewsroom/0.1'),
});

export interface NewsroomEnv {
  nodeEnv: 'development' | 'production' | 'test';
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  catalogUrl: string;
  catalogAdminToken: string;
  dryRun: boolean;
  autoPublish: boolean;
  followUpDays: number;
  updateWorks: boolean;
  maxStoriesPerRun: number;
  minImportance: number;
  maxItemAgeDays: number;
  steamIntervalHours: number;
  steamMinRatingCount: number;
  steamFromYear: number;
  traceContent: boolean;
  recordDir: string | undefined;
  intervalMinutes: number | undefined;
  userAgent: string;
  llm: LlmEnv;
}

export class NewsroomEnvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NewsroomEnvValidationError';
  }
}

export function loadNewsroomEnv(
  source: Record<string, string | undefined> = process.env,
  now: Date = new Date(),
): NewsroomEnv {
  const parsed = RawNewsroomEnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (issue) => `  ✗ ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new NewsroomEnvValidationError(
      `Invalid newsroom environment configuration:\n${lines.join('\n')}`,
    );
  }
  const raw = parsed.data;
  // Never send an OpenCode credential to a previous provider's LLM_BASE_URL.
  const llm = source.OPENCODE_API_KEY
    ? loadLlmEnv({
        LLM_BASE_URL: openCodeDeepSeek.baseUrl,
        LLM_API_KEY: source.OPENCODE_API_KEY,
        LLM_MODEL: openCodeDeepSeek.model,
        LLM_JSON_MODE: openCodeDeepSeek.jsonMode,
        LLM_EXTRA_BODY: JSON.stringify(openCodeDeepSeek.extraBody),
        LLM_TIMEOUT_MS: source.LLM_TIMEOUT_MS,
        LLM_MAX_OUTPUT_TOKENS: source.LLM_MAX_OUTPUT_TOKENS,
      })
    : loadLlmEnv(source);
  return {
    nodeEnv: raw.NODE_ENV,
    logLevel: raw.LOG_LEVEL,
    catalogUrl: raw.CATALOG_URL.replace(/\/+$/, ''),
    catalogAdminToken: raw.CATALOG_ADMIN_TOKEN,
    dryRun: raw.NEWSROOM_DRY_RUN,
    autoPublish: raw.NEWSROOM_AUTO_PUBLISH,
    followUpDays: raw.NEWSROOM_FOLLOW_UP_DAYS,
    updateWorks: raw.NEWSROOM_UPDATE_WORKS,
    maxStoriesPerRun: raw.NEWSROOM_MAX_STORIES_PER_RUN,
    minImportance: raw.NEWSROOM_MIN_IMPORTANCE,
    maxItemAgeDays: raw.NEWSROOM_MAX_ITEM_AGE_DAYS,
    steamIntervalHours: raw.NEWSROOM_STEAM_INTERVAL_HOURS,
    steamMinRatingCount: raw.NEWSROOM_STEAM_MIN_RATING_COUNT,
    steamFromYear: raw.NEWSROOM_STEAM_FROM_YEAR ?? now.getUTCFullYear(),
    traceContent: raw.NEWSROOM_TRACE_CONTENT,
    recordDir: raw.NEWSROOM_RECORD_DIR || undefined,
    intervalMinutes: raw.NEWSROOM_INTERVAL_MINUTES,
    userAgent: raw.NEWSROOM_USER_AGENT,
    llm,
  };
}
