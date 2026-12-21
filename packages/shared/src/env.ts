import { z } from 'zod';

/**
 * All configuration comes from environment variables (PRD §6.1), validated here at startup.
 *
 * Development/test get sensible defaults so a fresh clone runs with zero configuration.
 * Production refuses to boot without the critical variables, with actionable errors.
 */

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;

export const WORKER_QUEUE_NAMES = ['importer', 'trophies'] as const;
export type WorkerQueueName = (typeof WORKER_QUEUE_NAMES)[number];

const optionalString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().optional(),
);

const RawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3001),
  APP_URL: z.url().optional(),
  DATABASE_URL: z.string().startsWith('postgres', 'must be a postgres:// URL').optional(),
  REDIS_URL: z.string().startsWith('redis', 'must be a redis:// URL').optional(),
  AUTH_SECRET: z.string().min(16, 'must be at least 16 characters').optional(),
  // Empty string means "unset" (compose files pass optional keys through as '').
  CATALOG_URL: z.preprocess((value) => (value === '' ? undefined : value), z.url().optional()),
  /** Timeout for live central-catalog search calls on the interactive search path (ADR-0002). */
  CATALOG_SEARCH_TIMEOUT_MS: z.coerce.number().int().positive().default(1500),
  /**
   * Timeout for live central-catalog relation calls on the media-detail path
   * (ADR-0004). Tighter than search's: the page's primary content already
   * renders from the local row, so relations are worth less waiting — and this
   * lets an operator throttle the detail fan-out without crippling search.
   */
  CATALOG_RELATIONS_TIMEOUT_MS: z.coerce.number().int().positive().default(1000),
  /**
   * Timeout for live central-catalog news calls (ADR-0005). The most generous of
   * the three: the news page has no local content to fall back on, so a slow
   * answer still beats an empty one — and a 60s in-process memo means few
   * requests pay it.
   */
  CATALOG_NEWS_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  /**
   * Timeout for forwarding a feedback report to the catalog. Generous like news,
   * for the opposite reason: this is a write the reporter is watching, so a slow
   * success beats a fast failure they have to retype.
   */
  CATALOG_FEEDBACK_TIMEOUT_MS: z.coerce.number().int().positive().default(4000),
  TMDB_API_KEY: z.string().optional(),
  /**
   * Trakt API app Client ID, for importing a user's movies and watched series
   * (per season, ADR-0003). Registered at https://trakt.tv/oauth/applications;
   * public profiles need nothing else.
   */
  TRAKT_CLIENT_ID: optionalString,
  /**
   * Steam Web API key, for importing a user's game library. Created at
   * https://steamcommunity.com/dev/apikey; it reads any profile whose game
   * details are public, so one key covers every viewer of the instance.
   */
  STEAM_API_KEY: optionalString,
  RECOMMENDATIONS_MISTRAL_API_KEY: optionalString,
  /**
   * How the scrape sources (Letterboxd, MyAnimeList) fetch pages: `http`
   * (default), `browser` (always through Playwright) or `fallback` (plain HTTP,
   * escalating to the browser when Cloudflare challenges). Read by the fetcher
   * itself.
   */
  IMPORT_FETCH_MODE: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['http', 'browser', 'fallback']).optional(),
  ),
  /**
   * Attach the browser fetcher to an already-running Chromium instead of
   * launching one; read directly by the fetcher. Declared here so a bad URL fails
   * at boot rather than mid-import.
   */
  PLAYWRIGHT_WS_ENDPOINT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  /**
   * Emergency override for feature flags (ADR-0011): `key=on|off|0-100,key=off`.
   * Parsed by `parseFlagOverrides`, which warns about what it cannot read.
   */
  FEATURE_FLAGS: optionalString,
  /** Header your reverse proxy sets with the viewer's country, e.g. `cf-ipcountry`. */
  FLAG_COUNTRY_HEADER: optionalString,
  /** Fixed country for a single-region deployment; ISO 3166-1 alpha-2. */
  FLAG_COUNTRY: optionalString,
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  UPLOADS_DIR: z.string().default('./data/uploads'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** Set inside the monolith container: the API proxies non-API routes to the web SSR server. */
  WEB_PROXY_UPSTREAM: z.url().optional(),
  DISCORD_BOT_TOKEN: optionalString,
  DISCORD_CLIENT_SECRET: optionalString,
  DISCORD_APPLICATION_ID: optionalString,
  /** Registers slash commands on one guild (instant) instead of globally; for development. */
  DISCORD_GUILD_ID: optionalString,
  /** Resend API key; when set, mail goes over Resend's HTTPS API (works where SMTP is blocked). */
  RESEND_API_KEY: optionalString,
  /** Published Resend template (id or alias) for the verification mail, per locale; inline HTML when unset. */
  RESEND_VERIFY_TEMPLATE_EN: optionalString,
  RESEND_VERIFY_TEMPLATE_FR: optionalString,
  /** `smtp://` or `smtps://` URL with credentials; used when RESEND_API_KEY is unset. */
  SMTP_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().startsWith('smtp', 'must be an smtp:// or smtps:// URL').optional(),
  ),
  MAIL_FROM: optionalString,
  /** `off` lets an account sign in without confirming its email; for instances that cannot send mail. Off by default in development. */
  AUTH_EMAIL_VERIFICATION: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['on', 'off']).optional(),
  ),
  /** Cloudflare Turnstile on sign-up; set both keys or neither. */
  TURNSTILE_SITE_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    // Written into the widget page's script, so nothing that could break out of a string.
    z
      .string()
      .regex(/^[\w-]+$/, 'must be a Turnstile site key')
      .optional(),
  ),
  TURNSTILE_SECRET_KEY: optionalString,
  /** The queues this worker process consumes, comma-separated; both when unset. */
  WORKER_QUEUES: z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() !== ''
        ? value
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
        : undefined,
    z.array(z.enum(WORKER_QUEUE_NAMES)).nonempty().optional(),
  ),
  /**
   * Idle mode for a worker on a host that sleeps services without outbound
   * traffic (Railway serverless): after this many seconds with no import
   * waiting or running, it drops its Redis and database connections and serves
   * only `POST /wake` on PORT.
   */
  WORKER_IDLE_SECONDS: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
  /** Where the API pings an idle-mode worker after queueing an import, e.g. http://worker.railway.internal:8080/wake. */
  WORKER_WAKE_URL: z.preprocess((value) => (value === '' ? undefined : value), z.url().optional()),
});

const DEV_DEFAULTS = {
  DATABASE_URL: 'postgres://trackt:trackt@localhost:5432/trackt',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SECRET: 'trackt-dev-secret-do-not-use-in-production',
  CATALOG_URL: 'http://localhost:3002',
  MAIL_FROM: 'Trackt <no-reply@localhost>',
} as const;

/** How to fix each missing/invalid variable — shown in startup errors. */
const HINTS: Record<string, string> = {
  DATABASE_URL:
    'e.g. postgres://trackt:trackt@db:5432/trackt — the bundled docker-compose.yml sets this for you',
  REDIS_URL: 'e.g. redis://redis:6379 — the bundled docker-compose.yml sets this for you',
  AUTH_SECRET: 'generate one with: openssl rand -base64 32',
  CATALOG_URL:
    'base URL of the central slim catalog service (ADR-0001); unset disables federated search',
  TMDB_API_KEY:
    'optional — reserved for future per-instance enrichment (ADR-0001); free key at https://www.themoviedb.org/settings/api',
  TRAKT_CLIENT_ID:
    'optional — enables Trakt list imports; create an API app at https://trakt.tv/oauth/applications and use its Client ID',
  STEAM_API_KEY:
    'optional — enables Steam library imports; create a Web API key at https://steamcommunity.com/dev/apikey',
  IMPORT_FETCH_MODE:
    'optional — http|browser|fallback for the importers that scrape (Letterboxd, MyAnimeList); browser needs playwright installed',
  PLAYWRIGHT_WS_ENDPOINT:
    'optional — ws endpoint of a Chromium to attach to instead of launching one; read by the import browser fetcher',
  APP_URL: 'the public URL of this instance, e.g. https://trackt.example.com',
  DISCORD_BOT_TOKEN:
    'optional — enables the Discord bot; Bot → Token at https://discord.com/developers/applications',
  DISCORD_CLIENT_SECRET: 'optional, with DISCORD_APPLICATION_ID for Discord login',
  DISCORD_APPLICATION_ID:
    'optional — needed to register slash commands; General Information → Application ID',
  FEATURE_FLAGS:
    'optional — key=on|off|0-100 comma-separated, e.g. lists.custom=off; unknown keys are warned and ignored',
  FLAG_COUNTRY_HEADER:
    'optional — the header your own reverse proxy sets with the viewer country, e.g. cf-ipcountry',
  FLAG_COUNTRY: 'optional — ISO 3166-1 alpha-2 country for a single-region deployment, e.g. FR',
  RESEND_API_KEY:
    'sends sign-up verification mail over HTTPS; create a key at https://resend.com/api-keys (preferred on hosts that block SMTP, e.g. Railway)',
  RESEND_VERIFY_TEMPLATE_EN:
    'optional, with RESEND_API_KEY — id or alias of a published Resend template for the English verification mail; it gets CODE and VERIFY_URL',
  RESEND_VERIFY_TEMPLATE_FR:
    'optional, with RESEND_API_KEY — the same for the French verification mail',
  SMTP_URL:
    'sends sign-up verification mail over SMTP, e.g. smtps://user:pass@smtp.example.com:465',
  MAIL_FROM: 'sender address for verification mail, e.g. Trackt <no-reply@trackt.example.com>',
  AUTH_EMAIL_VERIFICATION:
    'on|off — set off to let new accounts sign in without confirming their email (no mail transport needed)',
  TURNSTILE_SITE_KEY:
    'optional, with TURNSTILE_SECRET_KEY — asks new accounts to pass Cloudflare Turnstile; create a widget at https://dash.cloudflare.com/?to=/:account/turnstile',
  TURNSTILE_SECRET_KEY:
    'optional, with TURNSTILE_SITE_KEY — the secret key of the same Turnstile widget',
  WORKER_QUEUES: 'optional — comma-separated subset of importer,trophies; both when unset',
  WORKER_IDLE_SECONDS:
    'optional — seconds without an import before the worker drops its connections so the host can sleep it',
  WORKER_WAKE_URL:
    'optional — URL the API POSTs to after queueing an import, e.g. http://worker.railway.internal:8080/wake',
};

export class EnvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvValidationError';
  }
}

export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  HOST: string;
  PORT: number;
  APP_URL: string;
  DATABASE_URL: string;
  REDIS_URL: string;
  AUTH_SECRET: string;
  /** Central slim-catalog base URL; undefined (production only) disables federated search. */
  CATALOG_URL?: string | undefined;
  CATALOG_SEARCH_TIMEOUT_MS: number;
  CATALOG_RELATIONS_TIMEOUT_MS: number;
  CATALOG_NEWS_TIMEOUT_MS: number;
  CATALOG_FEEDBACK_TIMEOUT_MS: number;
  TMDB_API_KEY?: string | undefined;
  TRAKT_CLIENT_ID?: string | undefined;
  /** Steam Web API key; unset disables the Steam import source. */
  STEAM_API_KEY?: string | undefined;
  RECOMMENDATIONS_MISTRAL_API_KEY?: string | undefined;
  /** Chosen transport for the scrape sources; unset means `http` (the fetcher's own default). */
  IMPORT_FETCH_MODE?: 'http' | 'browser' | 'fallback' | undefined;
  PLAYWRIGHT_WS_ENDPOINT?: string | undefined;
  FEATURE_FLAGS?: string | undefined;
  FLAG_COUNTRY_HEADER?: string | undefined;
  FLAG_COUNTRY?: string | undefined;
  LOG_LEVEL: (typeof LOG_LEVELS)[number];
  UPLOADS_DIR: string;
  S3_ENDPOINT?: string | undefined;
  S3_REGION?: string | undefined;
  S3_BUCKET?: string | undefined;
  S3_ACCESS_KEY_ID?: string | undefined;
  S3_SECRET_ACCESS_KEY?: string | undefined;
  WEB_PROXY_UPSTREAM?: string | undefined;
  DISCORD_BOT_TOKEN?: string | undefined;
  DISCORD_CLIENT_SECRET?: string | undefined;
  DISCORD_APPLICATION_ID?: string | undefined;
  DISCORD_GUILD_ID?: string | undefined;
  RESEND_API_KEY?: string | undefined;
  RESEND_VERIFY_TEMPLATE_EN?: string | undefined;
  RESEND_VERIFY_TEMPLATE_FR?: string | undefined;
  SMTP_URL?: string | undefined;
  MAIL_FROM: string;
  AUTH_EMAIL_VERIFICATION: 'on' | 'off';
  /** Public half of the Turnstile widget; set exactly when the secret is. */
  TURNSTILE_SITE_KEY?: string | undefined;
  TURNSTILE_SECRET_KEY?: string | undefined;
  WORKER_QUEUES: WorkerQueueName[];
  WORKER_IDLE_SECONDS?: number | undefined;
  WORKER_WAKE_URL?: string | undefined;
}

export interface LoadEnvOptions {
  /**
   * `worker` boots in production with only its database and Redis: auth and
   * mail settings belong to the API, and a separately deployed worker should not
   * need the instance's AUTH_SECRET.
   */
  role?: 'api' | 'worker';
}

function withHint(key: string): string {
  return HINTS[key] ? `${key} — ${HINTS[key]}` : key;
}

/**
 * Parse and validate configuration from `source` (defaults to process.env).
 * Throws {@link EnvValidationError} with a human-readable, actionable message on failure.
 */
export function loadEnv(
  source: Record<string, string | undefined> = process.env,
  { role = 'api' }: LoadEnvOptions = {},
): Env {
  const parsed = RawEnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => {
      const key = issue.path.join('.');
      return `  ✗ ${key}: ${issue.message}${HINTS[key] ? ` (${HINTS[key]})` : ''}`;
    });
    throw new EnvValidationError(`Invalid environment configuration:\n${lines.join('\n')}`);
  }

  const raw = parsed.data;
  const isProduction = raw.NODE_ENV === 'production';
  const emailVerification =
    raw.AUTH_EMAIL_VERIFICATION ?? (raw.NODE_ENV === 'development' ? 'off' : 'on');

  if (isProduction && role === 'worker') {
    const missing = (['DATABASE_URL', 'REDIS_URL'] as const).filter((key) => !raw[key]);
    if (missing.length > 0) {
      const lines = missing.map((key) => `  ✗ ${withHint(key)}`);
      throw new EnvValidationError(
        `Missing required environment variables in production:\n${lines.join('\n')}`,
      );
    }
  } else if (isProduction) {
    // APP_URL feeds better-auth's baseURL/trustedOrigins and the CORS allowlist:
    // a localhost fallback boots green but breaks every sign-in, so require it.
    const missing = (['DATABASE_URL', 'REDIS_URL', 'AUTH_SECRET', 'APP_URL'] as const).filter(
      (key) => !raw[key],
    );
    if (missing.length > 0) {
      const lines = missing.map((key) => `  ✗ ${withHint(key)}`);
      throw new EnvValidationError(
        `Missing required environment variables in production:\n${lines.join('\n')}`,
      );
    }
    // Verification on with no way to send the code means nobody can ever sign up.
    if (emailVerification === 'on' && !raw.RESEND_API_KEY && !raw.SMTP_URL) {
      throw new EnvValidationError(
        'Email verification is on but no mail transport is configured:\n' +
          `  ✗ ${withHint('RESEND_API_KEY')}\n` +
          `  ✗ ${withHint('SMTP_URL')}\n` +
          `  or ${withHint('AUTH_EMAIL_VERIFICATION')}`,
      );
    }
    if (emailVerification === 'on' && !raw.MAIL_FROM) {
      throw new EnvValidationError(
        `Missing required environment variables in production:\n  ✗ ${withHint('MAIL_FROM')}`,
      );
    }
  }

  // A secret alone refuses every sign-up; a site key alone shows a check nobody verifies.
  if (!raw.TURNSTILE_SITE_KEY !== !raw.TURNSTILE_SECRET_KEY) {
    const missing = raw.TURNSTILE_SITE_KEY ? 'TURNSTILE_SECRET_KEY' : 'TURNSTILE_SITE_KEY';
    throw new EnvValidationError(
      `Turnstile needs both of its keys, or neither:\n  ✗ ${withHint(missing)}`,
    );
  }

  // NODE_ENV defaults to development, so a bare-metal deployment that forgets
  // to set it would silently run on the well-known dev AUTH_SECRET. Warn loudly
  // (the Docker image sets NODE_ENV=production and is unaffected).
  if (raw.NODE_ENV === 'development' && !raw.AUTH_SECRET) {
    console.warn(
      '[trackt] NODE_ENV is "development" and AUTH_SECRET is unset — running with the ' +
        'built-in development secret. If this is a real deployment, set NODE_ENV=production ' +
        'and a unique AUTH_SECRET (openssl rand -base64 32).',
    );
  }

  // Empty string means "unset" for optional keys (compose files pass them through as '').
  const tmdbApiKey = raw.TMDB_API_KEY || undefined;

  return {
    ...raw,
    // The web dev server, not this API: mail links and Discord embeds point here.
    APP_URL: raw.APP_URL ?? 'http://localhost:3000',
    DATABASE_URL: raw.DATABASE_URL ?? DEV_DEFAULTS.DATABASE_URL,
    REDIS_URL: raw.REDIS_URL ?? DEV_DEFAULTS.REDIS_URL,
    AUTH_SECRET: raw.AUTH_SECRET ?? DEV_DEFAULTS.AUTH_SECRET,
    // In production an unset CATALOG_URL stays unset — every central read then
    // degrades on its own (local-only search, genre-overlap relations, an empty
    // news feed). Defaulting to localhost there would just fail opaquely.
    // 'test' is treated the same way on purpose: a suite that passes an empty
    // CATALOG_URL means "no central catalog", so it must not quietly talk to
    // whatever catalog the developer has running.
    CATALOG_URL:
      raw.CATALOG_URL ?? (raw.NODE_ENV === 'development' ? DEV_DEFAULTS.CATALOG_URL : undefined),
    TMDB_API_KEY: tmdbApiKey,
    MAIL_FROM: raw.MAIL_FROM ?? DEV_DEFAULTS.MAIL_FROM,
    AUTH_EMAIL_VERIFICATION: emailVerification,
    WORKER_QUEUES: raw.WORKER_QUEUES ?? [...WORKER_QUEUE_NAMES],
  };
}
