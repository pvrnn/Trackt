import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { OpenAiCompatibleClient } from '@trackt/llm';
import { createCatalogAdmin } from './catalog-admin-client.js';
import type { RunContext } from './context.js';
import { loadNewsroomEnv, newsroomEnabled, type NewsroomEnv } from './env.js';
import { loadPrompts } from './prompts.js';
import { createRecorder } from './record.js';
import { runOnce } from './run.js';
import { startTelemetry, traceFields, modelFetch } from './telemetry.js';
import { createWeb } from './web.js';

if (!newsroomEnabled()) {
  pino({ base: { service: 'newsroom' } }).warn(
    'newsroom disabled (NEWSROOM_ENABLED=false); nothing run',
  );
  process.exit(0);
}

const env = loadNewsroomEnv();
const log = pino({
  level: env.logLevel,
  mixin: traceFields,
  base: { service: 'newsroom' },
  ...(env.nodeEnv === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});

const telemetry = startTelemetry(log);

function context(env: NewsroomEnv): RunContext {
  const runId = randomUUID();
  return {
    config: env,
    admin: createCatalogAdmin({ baseUrl: env.catalogUrl, token: env.catalogAdminToken }),
    web: createWeb({
      userAgent: env.userAgent,
      hostIntervals: { 'api.steampowered.com': 300 },
    }),
    llm: new OpenAiCompatibleClient({ ...env.llm, fetchImpl: modelFetch(runId) }),
    model: env.llm.model,
    prompts: loadPrompts(),
    recorder: createRecorder(env.recordDir),
    // Every line of a run carries its id, which is also its row in the run history.
    log: log.child({ runId }),
    now: () => new Date(),
    runId,
  };
}

async function once(): Promise<boolean> {
  try {
    await runOnce(context(env));
    return true;
  } catch {
    // runOnce has already logged and recorded the failure.
    return false;
  } finally {
    try {
      if (env.intervalMinutes === undefined) await telemetry?.shutdown();
      else await telemetry?.forceFlush();
    } catch {
      log.warn({}, 'could not flush newsroom traces');
    }
  }
}

if (env.intervalMinutes === undefined) {
  process.exitCode = (await once()) ? 0 : 1;
} else {
  const intervalMs = env.intervalMinutes * 60_000;
  log.info({ intervalMinutes: env.intervalMinutes, dryRun: env.dryRun }, 'newsroom loop started');
  for (;;) {
    await once();
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
