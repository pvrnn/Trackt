import { randomUUID } from 'node:crypto';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import pino from 'pino';
import { OpenAiCompatibleClient } from '@trackt/llm';
import { createCatalogAdmin } from './catalog-admin-client.js';
import type { RunContext } from './context.js';
import { loadNewsroomEnv, newsroomEnabled, type NewsroomEnv } from './env.js';
import { loadPrompts } from './prompts.js';
import { createRecorder } from './record.js';
import { runOnce } from './run.js';
import { startTelemetry, WORKFLOW_NAME } from './telemetry.js';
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
  base: { service: 'newsroom' },
  ...(env.nodeEnv === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});
const telemetry = startTelemetry();
if (telemetry) log.info('traces exported over OTLP');

function context(env: NewsroomEnv): RunContext {
  const runId = randomUUID();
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
    // Every line of a run carries its id, which is also its row in the run history.
    log: log.child({ runId }),
    now: () => new Date(),
    runId,
  };
}

/** One OpenLLMetry workflow span per run; each model step is a task span beneath it. */
function once(): Promise<boolean> {
  const ctx = context(env);
  return trace.getTracer('@trackt/newsroom').startActiveSpan(
    `${WORKFLOW_NAME}.workflow`,
    {
      attributes: {
        'traceloop.span.kind': 'workflow',
        'traceloop.workflow.name': WORKFLOW_NAME,
        'traceloop.entity.name': WORKFLOW_NAME,
        'traceloop.association.properties.run_id': ctx.runId,
        'newsroom.dry_run': env.dryRun,
      },
    },
    async (span) => {
      try {
        await runOnce(ctx);
        return true;
      } catch (error) {
        // runOnce has already logged and recorded the failure.
        span.recordException(error as Error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
        return false;
      } finally {
        span.end();
      }
    },
  );
}

if (env.intervalMinutes === undefined) {
  process.exitCode = (await once()) ? 0 : 1;
  await telemetry?.shutdown().catch((error: unknown) => {
    log.warn({ err: String(error) }, 'could not export the run’s traces');
  });
} else {
  const intervalMs = env.intervalMinutes * 60_000;
  log.info({ intervalMinutes: env.intervalMinutes, dryRun: env.dryRun }, 'newsroom loop started');
  for (;;) {
    await once();
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
