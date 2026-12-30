import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.js';

export * from './schema/index.js';
export { schema };
export { isUniqueViolation } from './errors.js';
export { runMigrations } from './migrate.js';
export { seedMedia, seedMediaRelations } from './seed.js';
export { SEED_MEDIA, SEED_MEDIA_RELATIONS } from './seed-data.js';
export {
  buildProviderMediaRow,
  ensureWatchMetadata,
  findSoftDeletedMediaIds,
  insertNewProviderMedia,
  type PersistedMediaRow,
  type WatchMetadataOptions,
} from './catalog-media.js';
export { setAllProgress, setProgressUpTo, type ProgressMediaRow } from './progress.js';
export {
  computeTrophies,
  evaluateTrophies,
  recordTrophies,
  type TrophyEvidenceRow,
  type TrophyState,
} from './trophies.js';

export interface CreateDbOptions {
  /** Max pool connections (default 10). */
  max?: number;
}

export function createDb(databaseUrl: string, options: CreateDbOptions = {}) {
  const client = postgres(databaseUrl, { max: options.max ?? 10 });
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;
export {
  deleteExpiredLinkCodes,
  findLinkCode,
  hashLinkCode,
  issueLinkCode,
  redeemLinkCode,
  type DiscordIdentity,
} from './discord-link.js';
export { canViewMedia, visibleMediaSql } from './visibility.js';
export { checkInPart, setLogStatus, startLog } from './tracking.js';
export * from './picks.js';
export * from './prerequisites.js';
export * from './ballot.js';
export * from './hybrid-picks.js';
