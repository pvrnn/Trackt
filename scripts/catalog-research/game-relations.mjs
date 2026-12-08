/**
 * `node scripts/catalog-research/game-relations.mjs <command>`
 *
 * The hands of the game-relations agents (GAME-RELATIONS.md). An agent reads one
 * game, searches the catalog API and judges; this only fetches, refuses edges
 * that cannot be valid, publishes through `POST /v1/admin/relations`, and logs.
 *
 *   show <n>                                   the nth game of the seed (1-based) and its edges
 *   search <query> [--kind <kind>]             catalog search, every kind by default
 *   get <id>                                   one work in full, with its edges
 *   link <n> --from <id> --to <id> --type <t> --reason <text>
 *   unsure <n> --other <id|none> --type <t> --reason <text>
 *   done <n> --note <text>                     close the game; every game gets one
 *   batch <k>                                  the kth 100 games, most rated first, not yet closed
 *   export                                     links.jsonl → game-relations-patch.json, for apply-patch.mjs
 *
 * Needs CATALOG_API (default http://localhost:3012) and CATALOG_ADMIN_TOKEN.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { RELATION_TYPES } from './schema.mjs';

const root = resolve(import.meta.dirname, '../..');
const SEED = resolve(root, 'apps/catalog/seed/top-games-igdb.json');
const LOG_DIR = resolve(root, 'apps/catalog/seed/research/game-relations');
const API = process.env.CATALOG_API ?? 'http://localhost:3012';

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(
    ['kind', 'from', 'to', 'type', 'reason', 'other', 'note'].map((name) => [
      name,
      { type: 'string' },
    ]),
  ),
});
const [command, ...args] = positionals;

const fail = (message) => {
  console.error(`REFUSED: ${message}`);
  process.exit(1);
};

async function api(path, init) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${API}/v1${path}`, init).catch(() => null);
    if (!response && attempt >= 30) fail(`${API} is unreachable`);
    if (!response || (response.status === 429 && attempt < 30)) {
      await new Promise((done) => setTimeout(done, 3000));
      continue;
    }
    const body = await response.json();
    if (!response.ok) fail(`${response.status} ${body.error ?? JSON.stringify(body)}`);
    return body;
  }
}

/** The row a port, edition or DLC defers to: the parent itself, or its earliest release. */
function baseRowOf(game, games) {
  const parent = game.metadata?.parentTitle;
  if (!parent) return null;
  const named = games.filter((row) => row.title === parent && row.id !== game.id);
  // Homonyms: The Ultimate Doom (1995) expands Doom (1993), not Doom (2016).
  const own = named
    .filter((row) => !row.metadata?.parentTitle)
    .filter((row) => !game.year || !row.year || row.year <= game.year)
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0))[0];
  if (own) return own;
  const releases = [...named, ...(game.title === parent ? [game] : [])];
  return releases.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999))[0] ?? null;
}

const clip = (text, size) => {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > size ? `${flat.slice(0, size)}…` : flat;
};
const line = (work) =>
  [
    work.id,
    work.kind,
    `${work.title}${work.seasonNumber == null ? '' : ` [season ${work.seasonNumber}]`}`,
    work.year ?? '?',
    work.metadata?.igdbType ?? work.metadata?.format ?? '',
    work.metadata?.parentTitle ? `parent: ${work.metadata.parentTitle}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
const edgeLine = (edge) =>
  edge.direction === 'forward'
    ? `  this --${edge.type}--> ${line(edge)}`
    : `  ${line(edge)} --${edge.type}--> this`;

const edgesOf = async (id) => (await api(`/catalog/relations?id=${id}&limit=50`)).relations;

async function gameAt(position) {
  const n = Number(position);
  const games = JSON.parse(await readFile(SEED, 'utf8')).catalog_media;
  if (!Number.isInteger(n) || n < 1 || n > games.length) fail(`n must be 1-${games.length}`);
  return { n, game: games[n - 1], games };
}

async function log(file, entry) {
  await mkdir(LOG_DIR, { recursive: true });
  await appendFile(
    resolve(LOG_DIR, file),
    `${JSON.stringify({ ...entry, at: new Date().toISOString() })}\n`,
  );
}

async function describe(work, size) {
  console.log(line(work));
  if (work.synonyms?.length) console.log(`also: ${work.synonyms.slice(0, 6).join(' / ')}`);
  console.log(clip(work.description, size));
  const edges = await edgesOf(work.id);
  console.log(edges.length ? 'existing relations:' : 'existing relations: none');
  for (const edge of edges) console.log(edgeLine(edge));
}

const commands = {
  async show() {
    const { n, game, games } = await gameAt(args[0]);
    console.log(`#${n}`);
    await describe(game, 400);
    if (game.metadata?.parentTitle) {
      const base = baseRowOf(game, games);
      if (!base) console.log('base row: NOT IN CATALOG, treat this row as the base game');
      else if (base.id === game.id) console.log('base row: THIS ONE, search it like any game');
      else console.log(`base row: ${line(base)}`);
    }
  },

  async search() {
    const query = new URLSearchParams({ q: args.join(' '), limit: '12' });
    if (flags.kind) query.set('kind', flags.kind);
    const { results } = await api(`/catalog/search?${query}`);
    if (!results.length) console.log('no results');
    for (const hit of results) console.log(`${line(hit)} | ${clip(hit.description, 80)}`);
  },

  async get() {
    await describe(await api(`/catalog/media/${args[0]}`), 1200);
  },

  async link() {
    const { n, game } = await gameAt(args[0]);
    const { from, to, type, reason } = flags;
    if (!from || !to || !type || !reason) fail('link needs --from --to --type --reason');
    if (!RELATION_TYPES.includes(type)) fail(`type must be one of ${RELATION_TYPES.join(', ')}`);
    if (from === to) fail('a work cannot relate to itself');
    if (from !== game.id && to !== game.id) fail(`one end must be game #${n} (${game.id})`);

    const [source, target] = await Promise.all([from, to].map((id) => api(`/catalog/media/${id}`)));
    const bothGames = source.kind === 'game' && target.kind === 'game';
    if (bothGames && type !== 'remake') fail('between two games only `remake` is in scope');
    if (!bothGames && type === 'remake') fail('`remake` is only for game → game');
    if (type === 'remake' && source.year && target.year && source.year > target.year) {
      fail(`the original goes in --from: ${source.year} cannot be remade in ${target.year}`);
    }

    const existing = (await edgesOf(from)).filter((edge) => edge.id === to);
    if (existing.length) {
      fail(`already linked: ${existing.map(edgeLine).join('; ')}. If it is wrong, use unsure`);
    }

    const { created } = await api('/admin/relations', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.CATALOG_ADMIN_TOKEN}`,
      },
      body: JSON.stringify({ fromId: from, toId: to, type }),
    });
    if (!created) fail('already linked');
    await log('links.jsonl', {
      n,
      fromId: from,
      toId: to,
      type,
      from: `${source.title} (${source.kind}, ${source.year})`,
      to: `${target.title} (${target.kind}, ${target.year})`,
      reason,
    });
    console.log(`LINKED ${source.title} --${type}--> ${target.title}`);
  },

  async unsure() {
    const { n, game } = await gameAt(args[0]);
    const { other, type, reason } = flags;
    if (!other || !type || !reason) fail('unsure needs --other --type --reason');
    const work = other === 'none' ? null : await api(`/catalog/media/${other}`);
    await log('unsure.jsonl', {
      n,
      gameId: game.id,
      game: `${game.title} (${game.year})`,
      otherId: work?.id ?? null,
      other: work ? `${work.title} (${work.kind}, ${work.year})` : null,
      type,
      reason,
    });
    console.log('LOGGED as unsure');
  },

  async done() {
    const { n, game } = await gameAt(args[0]);
    if (!flags.note) fail('done needs --note');
    await log('done.jsonl', { n, gameId: game.id, game: game.title, note: flags.note });
    console.log(`DONE #${n}`);
  },

  async export() {
    const rows = (await readFile(resolve(LOG_DIR, 'links.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((row) => JSON.parse(row));
    const edges = rows
      .map(({ fromId, toId, type, from, to, reason }) => ({ fromId, toId, type, from, to, reason }))
      .sort((a, b) => a.fromId.localeCompare(b.fromId) || a.toId.localeCompare(b.toId));
    await writeFile(
      resolve(import.meta.dirname, 'game-relations-patch.json'),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), edges, edits: [] }, null, 2)}\n`,
    );
    console.log(`exported ${edges.length} edges`);
  },

  // Games 1-1100 were done in seed order before batches existed; leaving them out
  // by position, not by log, keeps every batch's membership fixed while agents run.
  async batch() {
    const k = Number(args[0]);
    const games = JSON.parse(await readFile(SEED, 'utf8')).catalog_media;
    const members = games
      .map((game, index) => ({ n: index + 1, ratings: game.metadata?.ratingCount ?? 0 }))
      .filter(({ n }) => n > 1100)
      .sort((a, b) => b.ratings - a.ratings || a.n - b.n)
      .slice((k - 1) * 100, k * 100);
    if (!members.length) fail(`no batch ${args[0]}`);
    const text = await readFile(resolve(LOG_DIR, 'done.jsonl'), 'utf8').catch(() => '');
    const closed = new Set(
      text
        .split('\n')
        .filter(Boolean)
        .map((row) => JSON.parse(row).n),
    );
    const open = members.map(({ n }) => n).filter((n) => !closed.has(n));
    console.log(open.length ? `${open.length} open: ${open.join(' ')}` : 'all closed');
  },
};

if (!commands[command]) fail(`unknown command; one of ${Object.keys(commands).join(', ')}`);
await commands[command]();
