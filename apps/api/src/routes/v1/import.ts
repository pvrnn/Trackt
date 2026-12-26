import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { importMatch, importRun, isUniqueViolation, type Db } from '@trackt/db';
import { ApiErrorSchema, ImportLogPreviewSchema, MediaKindSchema } from '@trackt/shared';
import {
  IMPORT_SOURCES,
  ImportError,
  ImportJobDataSchema,
  ImportJobResultSchema,
  ImportRequestSchema,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_FILES,
  ResolveMatchRequestSchema,
  ResolveMatchResultSchema,
  UncertainMatchListSchema,
  applyPickedEntry,
  previewPickedEntry,
  credentialsFromEnv,
  importJobId,
  isFileSource,
  readImportUpload,
  type ImportJobData,
  type ImportEntry,
  type ImportJobResult,
  type ImportSource,
} from '@trackt/imports';
import { loadMatchMedia, loadMatchLogs, type CatalogAccess } from '../../lib/import-matches.js';
import { getSessionUser } from '../../lib/session.js';

/**
 * Account imports (PRD §6): the producer half of the `importer` queue.
 *
 * The pipeline itself lives in `@trackt/imports` and the worker drives it, so
 * these routes do three things — say what this instance can import, enqueue one
 * job per (viewer, source) and kind of run, and report that job's state.
 *
 * Nothing here reads a provider. That is what keeps a slow scrape off the
 * request path, and it is why a missing credential is refused here (409) instead
 * of failing minutes later inside the worker.
 */

const JOB_STATES = ['waiting', 'active', 'completed', 'failed', 'delayed', 'unknown'] as const;
const ImportJobStateSchema = z.enum(JOB_STATES);
type ImportJobState = (typeof JOB_STATES)[number];

const ImportQueuedSchema = z.object({
  jobId: z.string(),
  state: ImportJobStateSchema,
  /** The `import_run` row tracking this import; null for a preview or without a database. */
  runId: z.string().nullable(),
});

const ImportRunSchema = z.object({
  id: z.string(),
  source: z.string(),
  profile: z.string(),
  state: z.enum(['queued', 'running', 'completed', 'failed']),
  progress: z.object({ done: z.number(), total: z.number() }),
  result: ImportJobResultSchema.nullable(),
  errorKind: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
});

const ImportRunListSchema = z.object({ runs: z.array(ImportRunSchema) });

const LIVE_RUN_STATES = ['queued', 'running'] as const;

async function liveRunId(db: Db, userId: string, source: ImportSource): Promise<string | null> {
  const [row] = await db
    .select({ id: importRun.id })
    .from(importRun)
    .where(
      and(
        eq(importRun.userId, userId),
        eq(importRun.source, source),
        inArray(importRun.state, LIVE_RUN_STATES),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

const ImportSourceStatusSchema = z.object({
  id: z.string(),
  label: z.string(),
  kinds: z.array(MediaKindSchema),
  /** `file`: the viewer uploads an export (`files` on the request) instead of naming a profile. */
  access: z.enum(['api', 'scrape', 'file']),
  requiresBrowser: z.boolean(),
  available: z.boolean(),
  /** Why it is unavailable — the env var to set, never a value. */
  reason: z.string().optional(),
});

const ImportSourcesSchema = z.object({ sources: z.array(ImportSourceStatusSchema) });

const ImportJobStatusSchema = z.object({
  jobId: z.string(),
  state: ImportJobStateSchema,
  progress: z.object({ done: z.number(), total: z.number() }),
  /** The job's result once it completes; null while it runs. */
  result: ImportJobResultSchema.nullable(),
  failedReason: z.string().nullable(),
  /** `ImportError.kind` when the import itself failed, so a client can say why. */
  errorKind: z.string().nullable(),
});

function normalizeState(state: string): ImportJobState {
  return (JOB_STATES as readonly string[]).includes(state) ? (state as ImportJobState) : 'unknown';
}

/** Queued but not yet claimed: an idle-mode worker may need waking to pick it up. */
function isPending(state: ImportJobState): boolean {
  return state === 'waiting' || state === 'delayed';
}

/** BullMQ progress is `0` until the processor reports, and an object afterwards. */
function readProgress(value: unknown): { done: number; total: number; errorKind: string | null } {
  if (typeof value !== 'object' || value === null) return { done: 0, total: 0, errorKind: null };
  const record = value as Record<string, unknown>;
  return {
    done: typeof record.done === 'number' ? record.done : 0,
    total: typeof record.total === 'number' ? record.total : 0,
    errorKind: typeof record.errorKind === 'string' ? record.errorKind : null,
  };
}

/** The worker writes the pipeline's own result, so a stale or foreign shape is reported as absent. */
function readResult(value: unknown): ImportJobResult | null {
  const parsed = ImportJobResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function jobOwner(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const owner = (data as { userId?: unknown }).userId;
  return typeof owner === 'string' ? owner : null;
}

/** A source the operator can actually run on this instance, or the reason they cannot. */
function sourceStatus(
  id: ImportSource,
  env: { IMPORT_FETCH_MODE?: string | undefined },
  credentialError: string | null,
): z.infer<typeof ImportSourceStatusSchema> {
  const definition = IMPORT_SOURCES[id];
  const base = {
    id: definition.id,
    label: definition.label,
    kinds: [...definition.kinds],
    access: definition.access,
    requiresBrowser: definition.browser !== undefined,
  };

  if (credentialError !== null) {
    return { ...base, available: false, reason: credentialError };
  }
  // Only a source HTTP is known to be refused for is blocked on the mode; one
  // that offers a browser path as an option still runs without it.
  if (definition.browser === 'required' && (env.IMPORT_FETCH_MODE ?? 'http') === 'http') {
    return {
      ...base,
      available: false,
      reason:
        'IMPORT_FETCH_MODE=browser or fallback is required for this source (it sits behind a Cloudflare challenge)',
    };
  }
  return { ...base, available: true };
}

export const importRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/me/import/sources',
    {
      schema: {
        tags: ['imports'],
        response: { 200: ImportSourcesSchema, 401: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const sources = Object.values(IMPORT_SOURCES)
        .filter((source) => !source.deprecated)
        .map(({ id }) => {
          try {
            credentialsFromEnv(app.deps.env, id);
          } catch (error) {
            if (error instanceof ImportError) return sourceStatus(id, app.deps.env, error.message);
            throw error;
          }
          return sourceStatus(id, app.deps.env, null);
        });

      return { sources };
    },
  );

  app.post(
    '/me/import',
    {
      // A file source's export travels in the body (a TV Time series export runs to megabytes).
      bodyLimit: MAX_IMPORT_FILE_BYTES * MAX_IMPORT_FILES,
      schema: {
        tags: ['imports'],
        body: ImportRequestSchema,
        response: {
          202: ImportQueuedSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const queue = app.deps.importQueue;
      if (!queue) return reply.status(503).send({ error: 'import queue unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const { source, overwrite, dryRun, files } = request.body;

      // Refuse at the door rather than after the job has been claimed and failed:
      // the operator can fix this, the viewer cannot.
      try {
        credentialsFromEnv(app.deps.env, source);
      } catch (error) {
        if (error instanceof ImportError) return reply.status(409).send({ error: error.message });
        throw error;
      }

      // A file is read here, not in the worker: one that is not the export is the
      // viewer's to fix, and the job carries only its compact form.
      let profile = request.body.profile;
      let upload: unknown;
      if (isFileSource(source)) {
        if (!files)
          return reply.status(400).send({ error: 'this source imports a file: attach it' });
        try {
          ({ upload, profile } = readImportUpload(source, files));
        } catch (error) {
          if (error instanceof ImportError) return reply.status(400).send({ error: error.message });
          throw error;
        }
      } else if (!profile) {
        return reply.status(400).send({ error: 'profile is required for this source' });
      }

      const db = app.deps.db;
      // A preview is not the run it previews: distinct ids keep one from
      // joining (and swallowing) the other in the queue.
      const jobId = importJobId(user.id, source, dryRun ?? false);
      const tracked = db !== undefined && !dryRun;

      const existing = await queue.getJob(jobId);
      if (existing) {
        const state = normalizeState(await existing.getState());
        // Waiting, running or scheduled: this IS the job the viewer meant.
        if (state !== 'completed' && state !== 'failed' && state !== 'unknown') {
          if (isPending(state)) app.deps.wakeWorker?.(request.log);
          const runId = tracked ? await liveRunId(db, user.id, source) : null;
          return reply.status(202).send({ jobId, state, runId });
        }
        // Finished jobs keep their id forever (BullMQ retains them so the result
        // can be read), so a re-run has to clear the id before re-adding it.
        await existing.remove();
      }

      let runId: string | null = null;
      if (tracked) {
        // No live job, so a live row is one the queue lost (a Redis flush, a
        // worker killed mid-run): close it, or it would hold the unique index.
        await db
          .update(importRun)
          .set({
            state: 'failed',
            errorKind: 'lost',
            error: 'the import queue lost this job',
            finishedAt: new Date(),
          })
          .where(
            and(
              eq(importRun.userId, user.id),
              eq(importRun.source, source),
              inArray(importRun.state, LIVE_RUN_STATES),
            ),
          );
        try {
          const [row] = await db
            .insert(importRun)
            .values({ userId: user.id, source, profile, overwrite: overwrite ?? false, jobId })
            .returning({ id: importRun.id });
          runId = row!.id;
        } catch (error) {
          // A concurrent request for the same source won the race: join its run.
          if (!isUniqueViolation(error)) throw error;
          return reply
            .status(202)
            .send({ jobId, state: 'waiting', runId: await liveRunId(db, user.id, source) });
        }
      }

      const data: ImportJobData = ImportJobDataSchema.parse({
        userId: user.id,
        source,
        profile,
        ...(upload === undefined ? {} : { upload }),
        ...(overwrite === undefined ? {} : { overwrite }),
        ...(dryRun === undefined ? {} : { dryRun }),
        ...(runId === null ? {} : { runId }),
      });

      let job;
      try {
        job = await queue.add('import', data, {
          jobId,
          attempts: 2,
          backoff: { type: 'exponential', delay: 10_000 },
        });
      } catch (error) {
        // Never leave a live row behind for a job that was never queued.
        if (db && runId) await db.delete(importRun).where(eq(importRun.id, runId));
        throw error;
      }
      app.deps.wakeWorker?.(request.log);
      return reply
        .status(202)
        .send({ jobId: job.id ?? jobId, state: normalizeState(await job.getState()), runId });
    },
  );

  app.get(
    '/me/import/runs',
    {
      schema: {
        tags: ['imports'],
        response: { 200: ImportRunListSchema, 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const rows = await db
        .select()
        .from(importRun)
        .where(eq(importRun.userId, user.id))
        .orderBy(desc(importRun.createdAt))
        .limit(50);
      if (rows.some((row) => row.state === 'queued')) app.deps.wakeWorker?.(request.log);

      return {
        runs: rows.map((row) => ({
          id: row.id,
          source: row.source,
          profile: row.profile,
          state: row.state,
          progress: { done: row.done, total: row.total },
          result: readResult(row.result),
          errorKind: row.errorKind,
          error: row.error,
          createdAt: row.createdAt.toISOString(),
          startedAt: row.startedAt?.toISOString() ?? null,
          finishedAt: row.finishedAt?.toISOString() ?? null,
        })),
      };
    },
  );

  /**
   * What the imports could not settle: a work that scored in the uncertain band,
   * or several rows that scored alike (see `import_match`). The pipeline stores
   * them; a client asks the viewer which row it is and writes the log from the
   * `entry` the row carries.
   */
  app.get(
    '/me/import/uncertain',
    {
      schema: {
        tags: ['imports'],
        response: {
          200: UncertainMatchListSchema,
          401: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const rows = await db
        .select()
        .from(importMatch)
        .where(and(eq(importMatch.userId, user.id), isNull(importMatch.resolvedAt)))
        // Closest call first: that is the one worth answering.
        .orderBy(desc(importMatch.bestScore), desc(importMatch.createdAt))
        .limit(200);

      const catalog: CatalogAccess = {
        catalogUrl: app.deps.env.CATALOG_URL,
        timeoutMs: app.deps.env.CATALOG_SEARCH_TIMEOUT_MS,
        logger: request.log,
      };
      const works = await loadMatchMedia(
        db,
        rows.flatMap((row) => row.candidates.map((candidate) => candidate.id)),
        catalog,
      );
      const logged = await loadMatchLogs(db, user.id, [...works.keys()]);

      return {
        matches: rows.map((row) => {
          const entry = row.entry as Partial<ImportEntry>;
          return {
            id: row.id,
            // The column is text (a new source must not need a migration); the
            // contract is the registry's closed set.
            source: row.source as ImportSource,
            externalId: row.externalId,
            kind: row.kind,
            title: row.title,
            year: row.year,
            seasonNumber: row.seasonNumber,
            status: row.status,
            progress: typeof entry.progress === 'number' ? entry.progress : 0,
            startedAt: entry.startedAt ?? null,
            finishedAt: entry.finishedAt ?? entry.completesAtPartCount?.finishedAt ?? null,
            outcome: row.outcome,
            bestScore: row.bestScore,
            candidates: row.candidates.map((candidate) => {
              const work = works.get(candidate.id);
              return {
                ...candidate,
                title: work?.title ?? candidate.title,
                kind: work?.kind ?? null,
                slug: work?.slug ?? null,
                coverUrl: work?.coverUrl ?? null,
                seasonNumber: work?.seasonNumber ?? null,
                preview: work
                  ? previewPickedEntry(
                      row.entry as unknown as ImportEntry,
                      { ...work, matchedBy: 'title', matchScore: candidate.score },
                      logged.get(work.id),
                    )
                  : null,
                inLog: work ? logged.has(work.id) : false,
              };
            }),
            createdAt: row.createdAt.toISOString(),
          };
        }),
      };
    },
  );

  app.get(
    '/me/import/uncertain/:id/preview/:mediaId',
    {
      schema: {
        tags: ['imports'],
        params: z.object({ id: z.uuid(), mediaId: z.uuid() }),
        response: {
          200: ImportLogPreviewSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      const { id, mediaId } = request.params;
      const [match] = await db
        .select({ entry: importMatch.entry })
        .from(importMatch)
        .where(
          and(
            eq(importMatch.id, id),
            eq(importMatch.userId, user.id),
            isNull(importMatch.resolvedAt),
          ),
        );
      if (!match) return reply.status(404).send({ error: 'match not found' });
      const works = await loadMatchMedia(db, [mediaId], {
        catalogUrl: app.deps.env.CATALOG_URL,
        timeoutMs: app.deps.env.CATALOG_SEARCH_TIMEOUT_MS,
        logger: request.log,
      });
      const work = works.get(mediaId);
      if (!work) return reply.status(404).send({ error: 'media not found' });
      const logs = await loadMatchLogs(db, user.id, [mediaId]);
      return previewPickedEntry(
        match.entry as unknown as ImportEntry,
        { ...work, matchedBy: 'title', matchScore: null },
        logs.get(mediaId),
      );
    },
  );

  /**
   * The viewer's answer to one match: a work they picked (a candidate, or one
   * they searched for) is logged from the entry the import kept, merging into a
   * log they already have; a skip only closes the question. Either way the row
   * is answered, so a later run of the same source leaves it alone.
   */
  app.post(
    '/me/import/uncertain/:id',
    {
      schema: {
        tags: ['imports'],
        params: z.object({ id: z.uuid() }),
        body: ResolveMatchRequestSchema,
        response: {
          200: ResolveMatchResultSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const owned = and(eq(importMatch.id, request.params.id), eq(importMatch.userId, user.id));
      const [match] = await db.select().from(importMatch).where(owned);
      if (!match) return reply.status(404).send({ error: 'import match not found' });
      if (match.resolvedAt) return reply.status(409).send({ error: 'already answered' });

      const body = request.body;
      if (body.action === 'skip') {
        await db
          .update(importMatch)
          .set({ resolvedAt: new Date(), resolvedMediaId: null })
          .where(and(owned, isNull(importMatch.resolvedAt)));
        return { outcome: 'skipped' as const, mediaId: null };
      }

      const works = await loadMatchMedia(db, [body.mediaId], {
        catalogUrl: app.deps.env.CATALOG_URL,
        timeoutMs: app.deps.env.CATALOG_SEARCH_TIMEOUT_MS,
        logger: request.log,
      });
      const work = works.get(body.mediaId);
      if (!work) return reply.status(404).send({ error: 'media not found' });

      // Claim the row first: a double tap must not write the log twice.
      const claimed = await db
        .update(importMatch)
        .set({ resolvedAt: new Date(), resolvedMediaId: work.id })
        .where(and(owned, isNull(importMatch.resolvedAt)))
        .returning({ id: importMatch.id });
      if (claimed.length === 0) return reply.status(409).send({ error: 'already answered' });

      const candidate = match.candidates.find((row) => row.id === work.id);
      try {
        const outcome = await applyPickedEntry(db, user.id, match.entry as unknown as ImportEntry, {
          id: work.id,
          kind: work.kind,
          title: work.title,
          partCount: work.partCount,
          seasonNumber: work.seasonNumber,
          matchedBy: 'title',
          matchScore: candidate?.score ?? null,
        });
        app.deps.refreshPicks?.(user.id);
        return { outcome, mediaId: work.id };
      } catch (error) {
        // Reopen the question rather than leave it answered with nothing logged.
        await db.update(importMatch).set({ resolvedAt: null, resolvedMediaId: null }).where(owned);
        throw error;
      }
    },
  );

  app.get(
    '/me/import/:jobId',
    {
      schema: {
        tags: ['imports'],
        params: z.object({ jobId: z.string().min(1) }),
        response: {
          200: ImportJobStatusSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const queue = app.deps.importQueue;
      if (!queue) return reply.status(503).send({ error: 'import queue unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const jobId = request.params.jobId;
      const job = await queue.getJob(jobId);
      if (!job) {
        return {
          jobId,
          state: 'unknown' as const,
          progress: { done: 0, total: 0 },
          result: null,
          failedReason: null,
          errorKind: null,
        };
      }
      // 404, not 403: another viewer's job must be indistinguishable from one that
      // never existed.
      if (jobOwner(job.data) !== user.id) {
        return reply.status(404).send({ error: 'import job not found' });
      }

      const state = normalizeState(await job.getState());
      if (isPending(state)) app.deps.wakeWorker?.(request.log);
      const progress = readProgress(job.progress);

      return {
        jobId: job.id ?? jobId,
        state,
        progress: { done: progress.done, total: progress.total },
        result: state === 'completed' ? readResult(job.returnvalue) : null,
        failedReason: state === 'failed' ? job.failedReason : null,
        errorKind: state === 'failed' ? progress.errorKind : null,
      };
    },
  );
};
