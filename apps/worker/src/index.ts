import { createServer } from 'node:http';
import { Redis } from 'ioredis';
import pino from 'pino';
import { Queue, Worker } from 'bullmq';
import { createDb } from '@trackt/db';
import type { ImportJobData, ImportJobResult } from '@trackt/imports';
import { EnvValidationError, QUEUES, loadEnv, type Env } from '@trackt/shared';
import { createIdleController } from './idle.js';
import { createImportProcessor } from './importer.js';

let env: Env;
try {
  env = loadEnv(process.env, { role: 'worker' });
} catch (error) {
  if (error instanceof EnvValidationError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const logger = pino({
  level: env.LOG_LEVEL,
  ...(env.NODE_ENV === 'development'
    ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } } }
    : {}),
});

/**
 * Boot-time dependency calls hang forever when the dependency is down (ioredis
 * retries indefinitely, postgres-js queues), so "worker started" would never log
 * and the hang would be silent. Fail fast instead — the orchestrator restarts
 * the container.
 */
async function withBootTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after 30s — is the service reachable?`)),
      30_000,
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

interface Consumers {
  importQueue: Queue;
  close(): Promise<void>;
}

/** Connects to Redis and Postgres and starts consuming imports. */
async function startConsumers(): Promise<Consumers> {
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  // ioredis retries forever by design (fine once running), but every failed
  // attempt emits 'error' — without a listener that would crash the process.
  connection.on('error', (error) => {
    logger.warn({ err: error }, 'redis connection error (retrying)');
  });
  // An import writes log rows, so this process needs the database too — and one
  // pool of two is plenty for a job that is one loop of single-row writes.
  const db = createDb(env.DATABASE_URL, { max: 2 });
  const disconnect = async () => {
    await db.$client.end().catch(() => undefined);
    connection.disconnect();
  };

  try {
    await withBootTimeout(connection.ping(), 'redis connectivity check');
    await withBootTimeout(db.execute('select 1'), 'database connectivity check');
  } catch (error) {
    await disconnect();
    throw error;
  }

  // BullMQ persists schedulers in Redis across upgrades, even after their consumer is gone.
  const retired = new Queue('trophies', { connection, skipMetasUpdate: true });
  try {
    await withBootTimeout(
      retired.removeJobScheduler('trophies-sweep'),
      'retired scheduler cleanup',
    );
  } catch (error) {
    logger.warn({ err: error }, 'could not retire old scheduler');
  } finally {
    await retired.close();
  }

  const processor = createImportProcessor({ db, env });
  const worker = new Worker<ImportJobData, ImportJobResult>(QUEUES.importer, processor, {
    connection,
    // An import is a scrape of somebody's profile: two at once is rude to the
    // provider and doubles the chance of being challenged.
    concurrency: 1,
  });
  const picksQueue = new Queue(QUEUES.picks, { connection });
  picksQueue.on('error', (error) =>
    logger.warn({ err: error }, 'recommendation queue unavailable'),
  );
  worker.on('completed', (job, result) => {
    if (!job.data.dryRun)
      void picksQueue
        .add(
          'import',
          { userId: job.data.userId },
          {
            removeOnComplete: true,
            removeOnFail: 100,
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
          },
        )
        .catch((error) =>
          logger.warn({ err: error }, 'could not refresh recommendations after import'),
        );
    logger.info(
      {
        job: job.id,
        source: result?.plan.source,
        profile: result?.plan.profile,
        created: result?.report?.created,
        total: result?.plan.total,
      },
      'import completed',
    );
  });
  worker.on('failed', (job, error) => {
    logger.error({ job: job?.id, err: error }, 'import failed');
  });
  worker.on('error', (error) => {
    logger.warn({ err: error }, 'worker error');
  });
  const importQueue = new Queue(QUEUES.importer, { connection });

  return {
    importQueue,
    close: async () => {
      try {
        await worker.close();
        await Promise.all([importQueue.close(), picksQueue.close()]);
      } finally {
        await disconnect();
      }
    },
  };
}

const exit = (code: number): never => process.exit(code);

if (env.WORKER_IDLE_SECONDS === undefined) {
  let consumers: Consumers;
  try {
    consumers = await startConsumers();
  } catch (error) {
    logger.error({ err: error }, 'worker boot failed');
    exit(1);
  }
  logger.info('import worker started');

  const shutdown = async (signal: string) => {
    logger.info(`received ${signal}, shutting down`);
    try {
      await consumers.close();
    } catch (error) {
      logger.error({ err: error }, 'error closing the worker');
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
} else {
  const idleSeconds = env.WORKER_IDLE_SECONDS;
  let consumers: Consumers | undefined;
  const controller = createIdleController({
    idleMs: idleSeconds * 1000,
    checkEveryMs: Math.min(30_000, idleSeconds * 1000),
    start: async () => {
      consumers = await startConsumers();
    },
    stop: async () => {
      await consumers?.close();
      consumers = undefined;
    },
    hasWork: async () => {
      const counts = await consumers!.importQueue.getJobCounts(
        'active',
        'waiting',
        'delayed',
        'prioritized',
        'waiting-children',
      );
      return Object.values(counts).some((count) => count > 0);
    },
    onIdle: () => logger.info({ idleSeconds }, 'no imports left: connections closed until woken'),
    onWake: () => logger.info('woken: consuming imports'),
    onCheckError: (error) => logger.warn({ err: error }, 'idle check failed'),
  });

  // The wake endpoint is the only way in once the consumers have stopped: the
  // API calls it after queueing an import (WORKER_WAKE_URL).
  const server = createServer((request, response) => {
    const path = request.url?.split('?')[0];
    if (path === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: 'ok', state: controller.state }));
      return;
    }
    if (path === '/wake' && request.method === 'POST') {
      controller.wake().then(
        () => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ state: controller.state }));
        },
        (error: unknown) => {
          logger.error({ err: error }, 'wake failed');
          response.writeHead(503, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: 'worker could not reach its dependencies' }));
        },
      );
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(env.PORT, env.HOST);

  // A boot is a wake: the host only starts this service for a request, or for
  // a deploy, and either way there may be imports waiting.
  try {
    await controller.wake();
  } catch (error) {
    logger.error({ err: error }, 'worker boot failed');
    exit(1);
  }
  logger.info({ port: env.PORT, idleSeconds }, 'worker started in idle mode');

  const shutdown = async (signal: string) => {
    logger.info(`received ${signal}, shutting down`);
    server.close();
    try {
      await controller.close();
    } catch (error) {
      logger.error({ err: error }, 'error closing the worker');
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
