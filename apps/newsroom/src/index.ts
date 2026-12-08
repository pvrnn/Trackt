import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { OpenAiCompatibleClient } from '@trackt/llm';
import { createCatalogAdmin } from './catalog-admin-client.js';
import type { RunContext } from './context.js';
import { loadNewsroomEnv, type NewsroomEnv } from './env.js';
import { loadPrompts } from './prompts.js';
import { createRecorder } from './record.js';
import { runOnce } from './run.js';
import { createWeb } from './web.js';

const env = loadNewsroomEnv();
const log = pino({
  level: env.logLevel,
  ...(env.nodeEnv === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});

function context(env: NewsroomEnv): RunContext {
  return {
    config: env,
    admin: createCatalogAdmin({ baseUrl: env.catalogUrl, token: env.catalogAdminToken }),
    web: createWeb({
      userAgent: env.userAgent,
      hostIntervals: { 'api.steampowered.com': 300 },
    }),
    llm: new OpenAiCompatibleClient(env.llm),
    model: env.llm.model,
    prompts: loadPrompts(),
    recorder: createRecorder(env.recordDir),
    log,
    now: () => new Date(),
    runId: `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
  };
}

async function once(): Promise<boolean> {
  try {
    await runOnce(context(env));
    return true;
  } catch (error) {
    log.error({ err: error }, 'run failed');
    return false;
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
