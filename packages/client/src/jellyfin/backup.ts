import type { JellyfinExport } from '@trackt/shared';
import { buildJellyfinExport, type JellyfinItemRow, type JellyfinPlays } from './history.js';
import { jsonArrayItems } from './json-stream.js';
import { openZipEntry, readZipEntries, ZipError, type ZipEntry } from './zip.js';

/**
 * A Jellyfin backup (Dashboard → Backups, 10.11 and later) is a zip with one
 * JSON array per database table under `Database/`. Four of them hold a viewer's
 * history. The archive also holds every user's password hash, API keys and
 * device tokens, which is why it is read here and never uploaded.
 */

export class JellyfinBackupError extends Error {
  constructor(
    readonly reason: 'not-a-zip' | 'not-a-backup' | 'too-old' | 'unreadable',
    message: string,
  ) {
    super(message);
  }
}

export interface JellyfinBackupUser {
  id: string;
  name: string;
}

export interface JellyfinBackup {
  users: JellyfinBackupUser[];
  /** Read one user's history; `onProgress` is 0–1 over the bytes to read. */
  read(user: JellyfinBackupUser, onProgress?: (fraction: number) => void): Promise<JellyfinExport>;
}

const TABLES = ['Users', 'UserData', 'BaseItems', 'BaseItemProviders'] as const;
type Table = (typeof TABLES)[number];

/** `Database/UserData.json`, allowing for a schema prefix (`Database/dbo.UserData.json`). */
function findTables(entries: Map<string, ZipEntry>): Partial<Record<Table, ZipEntry>> {
  const found: Partial<Record<Table, ZipEntry>> = {};
  for (const entry of entries.values()) {
    const match = /^Database\/(?:[^/]*\.)?([^./]+)\.json$/i.exec(entry.name);
    const table = TABLES.find((name) => name.toLowerCase() === match?.[1]?.toLowerCase());
    if (table) found[table] = entry;
  }
  return found;
}

type Row = Record<string, unknown>;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
const int = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null;
const id = (value: unknown): string | null => text(value)?.toLowerCase() ?? null;

/** `MediaBrowser.Controller.Entities.TV.Episode` → `episode`. */
function itemType(value: unknown): JellyfinItemRow['type'] | null {
  const name = text(value)?.split('.').at(-1);
  return name === 'Movie'
    ? 'movie'
    : name === 'Episode'
      ? 'episode'
      : name === 'Series'
        ? 'series'
        : null;
}

async function* rows(
  blob: Blob,
  entry: ZipEntry,
  onRead?: (bytes: number) => void,
): AsyncGenerator<Row> {
  for await (const item of jsonArrayItems(await openZipEntry(blob, entry, onRead))) {
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) yield item as Row;
  }
}

export async function openJellyfinBackup(blob: Blob): Promise<JellyfinBackup> {
  let entries: Map<string, ZipEntry>;
  try {
    entries = await readZipEntries(blob);
  } catch (error) {
    if (error instanceof ZipError) throw new JellyfinBackupError('not-a-zip', error.message);
    throw error;
  }
  const tables = findTables(entries);
  if (!entries.has('manifest.json') || !tables.Users) {
    // A pre-10.11 server has no backup feature; a hand-made zip of its data folder has a database file instead.
    const legacy = [...entries.keys()].some((name) =>
      /(?:^|\/)(?:library|jellyfin)\.db$/i.test(name),
    );
    throw new JellyfinBackupError(
      legacy ? 'too-old' : 'not-a-backup',
      legacy
        ? 'this is a copy of the data folder, not a backup made by Jellyfin 10.11 or later'
        : 'this zip is not a Jellyfin backup',
    );
  }
  const userData = tables.UserData;
  const items = tables.BaseItems;
  const providers = tables.BaseItemProviders;
  if (!userData || !items || !providers) {
    throw new JellyfinBackupError('not-a-backup', 'this backup was made without its database');
  }

  const users: JellyfinBackupUser[] = [];
  for await (const row of rows(blob, tables.Users)) {
    const userId = id(row.Id);
    const name = text(row.Username);
    if (userId && name) users.push({ id: userId, name });
  }
  users.sort((left, right) => left.name.localeCompare(right.name));

  return {
    users,
    async read(user, onProgress) {
      const total = userData.compressedSize + items.compressedSize + providers.compressedSize;
      let done = 0;
      const onRead = (bytes: number) => {
        done += bytes;
        onProgress?.(total > 0 ? Math.min(1, done / total) : 1);
      };

      try {
        const plays = new Map<string, JellyfinPlays>();
        for await (const row of rows(blob, userData, onRead)) {
          if (id(row.UserId) !== user.id) continue;
          const itemId = id(row.ItemId);
          if (!itemId) continue;
          plays.set(itemId, {
            played: row.Played === true,
            playCount: int(row.PlayCount) ?? 0,
            lastPlayedAt: text(row.LastPlayedDate),
            positionTicks:
              typeof row.PlaybackPositionTicks === 'number' ? row.PlaybackPositionTicks : 0,
            favourite: row.IsFavorite === true,
          });
        }

        const library = new Map<string, JellyfinItemRow>();
        for await (const row of rows(blob, items, onRead)) {
          const type = itemType(row.Type);
          const itemId = id(row.Id);
          if (!type || !itemId) continue;
          const itemPlays = plays.get(itemId) ?? null;
          // Every show is kept (they are few); a film or an episode only when touched.
          if (type !== 'series' && itemPlays === null) continue;
          library.set(itemId, {
            id: itemId,
            type,
            title: text(row.Name),
            year: int(row.ProductionYear),
            providerIds: {},
            seriesId: id(row.SeriesId),
            season: int(row.ParentIndexNumber),
            episode: int(row.IndexNumber),
            plays: itemPlays,
          });
        }

        for await (const row of rows(blob, providers, onRead)) {
          const item = library.get(id(row.ItemId) ?? '');
          const key = text(row.ProviderId);
          const value = text(row.ProviderValue);
          if (item && item.type !== 'episode' && key && value) item.providerIds[key] = value;
        }

        return buildJellyfinExport({
          user: user.name,
          server: null,
          via: 'backup',
          rows: library.values(),
        });
      } catch (error) {
        if (error instanceof JellyfinBackupError) throw error;
        throw new JellyfinBackupError(
          'unreadable',
          `the backup could not be read: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
  };
}
