import { describe, expect, it } from 'vitest';
import { JellyfinExportSchema } from '@trackt/shared';
import { JellyfinBackupError, openJellyfinBackup } from '../src/jellyfin/backup.js';
import { jsonArrayItems } from '../src/jellyfin/json-stream.js';
import { openZipEntry, readZipEntries } from '../src/jellyfin/zip.js';

async function deflateRaw(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A zip as .NET's `ZipArchive` writes one: deflated entries, no CRC check on our side. */
async function zip(files: Record<string, string>, { store = false } = {}): Promise<Blob> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const raw = encoder.encode(content);
    const data = store ? raw : await deflateRaw(raw);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, store ? 0 : 8, true);
    local.setUint32(18, data.byteLength, true);
    local.setUint32(22, raw.byteLength, true);
    local.setUint16(26, nameBytes.byteLength, true);
    locals.push(new Uint8Array(local.buffer), nameBytes, data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(10, store ? 0 : 8, true);
    central.setUint32(20, data.byteLength, true);
    central.setUint32(24, raw.byteLength, true);
    central.setUint16(28, nameBytes.byteLength, true);
    central.setUint32(42, offset, true);
    centrals.push(new Uint8Array(central.buffer), nameBytes);
    offset += 30 + nameBytes.byteLength + data.byteLength;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...locals, ...centrals, new Uint8Array(end.buffer)] as BlobPart[]);
}

/** A stream that hands over `text` in pieces of `size` bytes, splitting wherever that falls. */
function chunked(text: string, size: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const items: unknown[] = [];
  for await (const item of jsonArrayItems(stream)) items.push(item);
  return items;
}

describe('jsonArrayItems', () => {
  const ARRAY = JSON.stringify([
    { Name: 'Brace { in a string }', Nested: { list: [1, [2, 3]] } },
    { Name: 'Quote \\" and "escaped" quote', Data: null },
    { Name: 'Émilie — non-ASCII 🎬' },
  ]);

  it('yields each element however the bytes are cut', async () => {
    const whole = await collect(chunked(ARRAY, ARRAY.length * 4));
    expect(whole).toEqual(JSON.parse(ARRAY));
    for (const size of [1, 2, 3, 7, 64]) {
      expect(await collect(chunked(ARRAY, size))).toEqual(JSON.parse(ARRAY));
    }
  });

  it('reads an empty array as nothing and refuses a cut-off one', async () => {
    expect(await collect(chunked('[]', 1))).toEqual([]);
    await expect(collect(chunked('[{"a":1},{"b":', 4))).rejects.toThrow(/part-way/);
  });
});

describe('zip reader', () => {
  it('lists entries and inflates or passes through each one', async () => {
    for (const store of [false, true]) {
      const blob = await zip(
        { 'Database/A.json': '[1]', 'manifest.json': '{"ok":true}' },
        { store },
      );
      const entries = await readZipEntries(blob);
      expect([...entries.keys()]).toEqual(['Database/A.json', 'manifest.json']);
      const stream = await openZipEntry(blob, entries.get('manifest.json')!);
      expect(await new Response(stream).text()).toBe('{"ok":true}');
    }
  });

  it('refuses something that is not a zip', async () => {
    await expect(readZipEntries(new Blob(['hello']))).rejects.toThrow(/not a zip/);
  });
});

const USER = '0d7a2f1e-0000-4000-8000-000000000001';
const OTHER = '0d7a2f1e-0000-4000-8000-000000000002';
const MOVIE = 'MediaBrowser.Controller.Entities.Movies.Movie';
const EPISODE = 'MediaBrowser.Controller.Entities.TV.Episode';
const SERIES = 'MediaBrowser.Controller.Entities.TV.Series';

function backup(overrides: Record<string, string> = {}): Promise<Blob> {
  const tables = {
    'manifest.json': JSON.stringify({ ServerVersion: '10.11.0' }),
    'Database/Users.json': JSON.stringify([
      { Id: USER.toUpperCase(), Username: 'paul', Password: '$PBKDF2$secret' },
      { Id: OTHER, Username: 'guest' },
    ]),
    'Database/UserData.json': JSON.stringify([
      {
        UserId: USER,
        ItemId: 'm1',
        Played: true,
        PlayCount: 2,
        LastPlayedDate: '2025-03-04T21:00:00Z',
        PlaybackPositionTicks: 0,
        IsFavorite: true,
      },
      {
        UserId: USER,
        ItemId: 'm2',
        Played: false,
        PlayCount: 0,
        LastPlayedDate: '2025-05-01T20:00:00',
        PlaybackPositionTicks: 1200,
        IsFavorite: false,
      },
      {
        UserId: USER,
        ItemId: 'm3',
        Played: false,
        PlayCount: 0,
        LastPlayedDate: null,
        PlaybackPositionTicks: 0,
        IsFavorite: false,
      },
      {
        UserId: USER,
        ItemId: 'e1',
        Played: true,
        PlayCount: 1,
        LastPlayedDate: '2024-01-02T10:00:00Z',
        PlaybackPositionTicks: 0,
        IsFavorite: false,
      },
      {
        UserId: USER,
        ItemId: 'e2',
        Played: true,
        PlayCount: 1,
        LastPlayedDate: '0001-01-01T00:00:00',
        PlaybackPositionTicks: 0,
        IsFavorite: false,
      },
      {
        UserId: USER,
        ItemId: 's1',
        Played: false,
        PlayCount: 0,
        LastPlayedDate: null,
        PlaybackPositionTicks: 0,
        IsFavorite: true,
      },
      {
        UserId: OTHER,
        ItemId: 'm9',
        Played: true,
        PlayCount: 1,
        LastPlayedDate: '2025-01-01T00:00:00Z',
        PlaybackPositionTicks: 0,
        IsFavorite: false,
      },
    ]),
    'Database/BaseItems.json': JSON.stringify([
      { Id: 'm1', Type: MOVIE, Name: 'Arrival', ProductionYear: 2016, Data: '{"huge":"blob"}' },
      { Id: 'm2', Type: MOVIE, Name: 'Dune', ProductionYear: 2021 },
      { Id: 'm3', Type: MOVIE, Name: 'Untouched', ProductionYear: 2000 },
      { Id: 'm9', Type: MOVIE, Name: 'Someone else’s', ProductionYear: 2001 },
      { Id: 's1', Type: SERIES, Name: 'Severance', ProductionYear: 2022 },
      { Id: 's2', Type: SERIES, Name: 'Not watched', ProductionYear: 2010 },
      {
        Id: 'e1',
        Type: EPISODE,
        Name: 'Good News About Hell',
        SeriesId: 's1',
        ParentIndexNumber: 1,
        IndexNumber: 1,
      },
      {
        Id: 'e2',
        Type: EPISODE,
        Name: 'Half Loop',
        SeriesId: 's1',
        ParentIndexNumber: 1,
        IndexNumber: 2,
      },
    ]),
    'Database/BaseItemProviders.json': JSON.stringify([
      { ItemId: 'm1', ProviderId: 'Tmdb', ProviderValue: '329865' },
      { ItemId: 'm1', ProviderId: 'Imdb', ProviderValue: 'tt2543164' },
      { ItemId: 's1', ProviderId: 'Tvdb', ProviderValue: '371980' },
      { ItemId: 'e1', ProviderId: 'Tvdb', ProviderValue: '8000001' },
      { ItemId: 'm9', ProviderId: 'Tmdb', ProviderValue: '1' },
    ]),
    'Database/ApiKeys.json': JSON.stringify([{ AccessToken: 'never-read' }]),
    ...overrides,
  };
  return zip(tables);
}

describe('openJellyfinBackup', () => {
  it('lists the users, then reads one user’s history and nothing else', async () => {
    const opened = await openJellyfinBackup(await backup());
    expect(opened.users).toEqual([
      { id: OTHER, name: 'guest' },
      { id: USER, name: 'paul' },
    ]);

    const fractions: number[] = [];
    const history = await opened.read(opened.users[1]!, (fraction) => fractions.push(fraction));
    expect(JellyfinExportSchema.parse(history)).toEqual(history);
    expect(fractions.at(-1)).toBe(1);
    expect(history).toMatchObject({ user: 'paul', server: null, via: 'backup' });

    expect(history.movies).toEqual([
      {
        id: 'm1',
        title: 'Arrival',
        year: 2016,
        providerIds: { Tmdb: '329865', Imdb: 'tt2543164' },
        favourite: true,
        played: true,
        playCount: 2,
        lastPlayedAt: '2025-03-04',
        inProgress: false,
      },
      {
        id: 'm2',
        title: 'Dune',
        year: 2021,
        providerIds: {},
        favourite: false,
        played: false,
        playCount: 0,
        lastPlayedAt: '2025-05-01',
        inProgress: true,
      },
    ]);
    expect(history.series).toEqual([
      {
        id: 's1',
        title: 'Severance',
        year: 2022,
        providerIds: { Tvdb: '371980' },
        favourite: true,
      },
    ]);
    expect(history.episodes).toEqual([
      {
        seriesId: 's1',
        season: 1,
        episode: 1,
        played: true,
        playCount: 1,
        lastPlayedAt: '2024-01-02',
        inProgress: false,
      },
      // `DateTime.MinValue` is Jellyfin's "never", not year 1.
      {
        seriesId: 's1',
        season: 1,
        episode: 2,
        played: true,
        playCount: 1,
        lastPlayedAt: null,
        inProgress: false,
      },
    ]);
  });

  it('names what it was given when it is not a 10.11 backup', async () => {
    const reason = async (blob: Blob) =>
      openJellyfinBackup(blob).then(
        () => null,
        (error: unknown) => (error instanceof JellyfinBackupError ? error.reason : error),
      );
    expect(await reason(new Blob(['not a zip']))).toBe('not-a-zip');
    expect(await reason(await zip({ 'data/jellyfin.db': 'SQLite format 3' }))).toBe('too-old');
    expect(await reason(await zip({ 'photos/cat.jpg': 'meow' }))).toBe('not-a-backup');
  });
});
