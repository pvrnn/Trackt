import { popularityScores, type MediaKind } from '@trackt/shared';

export const RECOMMENDATION_VERSION = 3;
const reserve = 50;
const bridges: Partial<Record<MediaKind, MediaKind>> = {
  movie: 'series',
  series: 'movie',
  anime: 'manga',
  manga: 'anime',
};

export interface Work {
  id: string;
  seq: number;
  title: string;
  name: string;
  kind: MediaKind;
  key: string | null;
  audience: number;
  quality: number;
  popularity: number;
  eligible: boolean;
  blocked: boolean;
  listed: string[];
  related: Set<string>;
  tags: string[];
  genres: string[];
  moods: string[];
  settings: string[];
  worlds: string[];
  universes: string[];
  gameplay: string[];
  pacing: string | null;
}

type Feature =
  'tags' | 'genres' | 'moods' | 'settings' | 'worlds' | 'universes' | 'gameplay' | 'pace';
interface Candidate {
  work: Work;
  score: number;
}

function duplicate(a: Work, b: Work) {
  return a.name === b.name || (a.key !== null && a.key === b.key);
}

// A title and a Steam/collection key can collide with two different rows.
// Resolve both in final rank order, including the two pinned rows.
function unique(list: Candidate[], priority: Candidate[] = []) {
  const result = priority.slice();
  const names = new Set(result.map((c) => c.work.name));
  const keys = new Set(result.map((c) => c.work.key));
  for (const candidate of list) {
    const { name, key } = candidate.work;
    if (names.has(name) || (key && keys.has(key))) continue;
    result.push(candidate);
    names.add(name);
    keys.add(key);
    if (result.length === reserve) break;
  }
  return result;
}

// The inverted lists count intersections once per source. Scanning every pair of
// string arrays instead would make a complete catalog refresh prohibitively slow.
function featureIndex(rows: Work[], field: Feature) {
  function terms(w: Work) {
    return field === 'pace' ? (w.pacing ? [w.pacing] : []) : w[field];
  }
  const byTerm = new Map<string, number[]>();
  const norms = new Float64Array(rows.length);
  rows.forEach((row, i) => {
    const values = terms(row);
    norms[i] = values.length ? 1 / Math.sqrt(values.length) : 0;
    for (const term of new Set(values)) {
      let postings = byTerm.get(term);
      if (!postings) byTerm.set(term, (postings = []));
      postings.push(i);
    }
  });
  const counts = new Uint16Array(rows.length);
  const similarities = new Float64Array(rows.length);
  return (source: Work) => {
    counts.fill(0);
    const values = terms(source);
    if (!values.length) return similarities.fill(0);
    for (const term of values) {
      const ids = byTerm.get(term);
      if (ids) for (const i of ids) counts[i]!++;
    }
    const scale = 1 / Math.sqrt(values.length);
    for (let i = 0; i < rows.length; i++) similarities[i] = counts[i]! * scale * norms[i]!;
    return similarities;
  };
}

function group(rows: Work[]) {
  rows.sort((a, b) => b.audience - a.audience || a.id.localeCompare(b.id));
  const tags = featureIndex(rows, 'tags'),
    genres = featureIndex(rows, 'genres'),
    moods = featureIndex(rows, 'moods'),
    settings = featureIndex(rows, 'settings'),
    worlds = featureIndex(rows, 'worlds'),
    universes = featureIndex(rows, 'universes'),
    gameplay = featureIndex(rows, 'gameplay'),
    pace = featureIndex(rows, 'pace');
  const ids = new Map(rows.map((w, i) => [w.id, i]));
  const bonus = new Float64Array(rows.length);
  const banned = new Uint8Array(rows.length);
  const base = Float64Array.from(rows, (w) => 8 * w.popularity + 5 * w.quality);
  const scores = new Float64Array(rows.length);
  const buckets = Array.from({ length: 13 }, () => [] as number[]);

  return (source: Work, cross: boolean) => {
    const list: Candidate[] = [];
    const provider: number[] = [];
    bonus.fill(0);
    banned.fill(0);
    for (const id of source.related) {
      const pos = ids.get(id);
      if (pos !== undefined) banned[pos] = 1;
    }
    source.listed.forEach((id, rank) => {
      const pos = ids.get(id);
      if (pos === undefined || banned[pos] || id === source.id || bonus[pos]) return;
      bonus[pos] = 10 / (1 + rank / 16);
      provider.push(pos);
    });
    const t = tags(source),
      g = genres(source),
      m = moods(source),
      s = settings(source),
      w = worlds(source),
      u = universes(source),
      p = pace(source),
      game = gameplay(source);
    const games = source.kind === 'game';
    const screen = source.kind === 'movie' || source.kind === 'series';
    for (const bucket of buckets) bucket.length = 0;
    const valid = (i: number) => {
      const target = rows[i]!;
      if (target.blocked || duplicate(source, target)) return false;
      return (
        !u[i] ||
        !(source.name.startsWith(target.name + ':') || target.name.startsWith(source.name + ':'))
      );
    };
    let floor = 0;
    for (let i = 0; i < rows.length; i++) {
      if (banned[i]) continue;
      if (cross) {
        if (!g[i] || !t[i] || (screen ? !u[i] : t[i]! < 0.3 || g[i]! < 0.5 - 1e-12 || !m[i]))
          continue;
      } else if (t[i] || w[i] || u[i] || g[i] || (m[i] && s[i])) {
        // Same 150-work shortlist as the live hybrid, in descending audience order.
        const tier =
          (t[i] ? 4 : 0) +
          (m[i] ? 2 : 0) +
          (w[i] ? 2 : 0) +
          (u[i] ? 2 : 0) +
          (s[i] ? 1 : 0) +
          (g[i] ? 1 : 0);
        const bucket = buckets[tier]!;
        if (bucket.length < 150 && rows[i]!.title !== source.title) bucket.push(i);
      }
      const similarity =
        (games ? 10 : 22) * t[i]! +
        (games ? 7 : 15) * g[i]! +
        10 * m[i]! +
        4 * s[i]! +
        3 * w[i]! +
        2 * p[i]! +
        (games ? 20 * game[i]! : 0);
      // A distributes the 20 semantic points over the same 56 structured points.
      const score = (similarity * 76) / 56 + base[i]! + bonus[i]! + u[i]!;
      scores[i] = score;
      if (score < floor || !valid(i)) continue;
      const work = rows[i]!;
      let at = list.length;
      while (at) {
        const prev = list[at - 1]!;
        if (prev.score > score || (prev.score === score && prev.work.id < work.id)) break;
        at--;
      }
      list.splice(at, 0, { work, score });
      if (list.length > reserve * 2) floor = list.pop()!.score;
    }
    if (cross) return unique(list);

    const shortlist: number[] = [];
    for (let tier = 12; tier > 0 && shortlist.length < 150; tier--)
      shortlist.push(...buckets[tier]!);
    const legacy = (i: number) =>
      4 * t[i]! + 2 * m[i]! + 2 * w[i]! + 2 * u[i]! + s[i]! + g[i]! + p[i]!;
    const similar = shortlist
      .slice(0, 150)
      .sort((a, b) => legacy(b) - legacy(a) || a - b)
      .slice(0, 24);
    const pinned: Candidate[] = [];
    const seen = new Set<string>();
    for (const i of blend(provider, similar, 24)) {
      const work = rows[i]!;
      if (seen.has(work.name)) continue;
      seen.add(work.name);
      if (valid(i) && !pinned.some((c) => duplicate(c.work, work)))
        pinned.push({ work, score: scores[i]! });
      if (pinned.length === 2 || seen.size === 12) break;
    }
    return unique(list, pinned);
  };
}

export function blend<T>(provider: T[], similar: T[], limit: number) {
  const ids = new Set<T>();
  while (ids.size < limit && (provider.length || similar.length)) {
    const next =
      ids.size % 3 === 2
        ? (similar.shift() ?? provider.shift())
        : (provider.shift() ?? similar.shift());
    if (next !== undefined) ids.add(next);
  }
  return [...ids];
}

export function createRanker(works: Work[]) {
  const groups = new Map<MediaKind, Work[]>();
  for (const work of works) {
    let rows = groups.get(work.kind);
    if (!rows) groups.set(work.kind, (rows = []));
    rows.push(work);
  }
  const indexes = new Map<MediaKind, ReturnType<typeof group>>();
  for (const [kind, works] of groups) {
    const rows = works.filter((w) => w.eligible);
    const percentiles = popularityScores(
      rows.map((w) => w.audience),
      works.map((w) => w.audience),
    );
    for (const row of works) row.popularity = percentiles.get(row.audience) ?? 0;
    indexes.set(kind, group(rows));
  }
  return (source: Work) => {
    const list = indexes.get(source.kind)?.(source, false) ?? [];
    const alt = bridges[source.kind];
    if (
      !alt ||
      list.length < 4 ||
      (!source.universes.length && (source.kind === 'movie' || source.kind === 'series'))
    )
      return list;
    const others = (indexes.get(alt)?.(source, true) ?? []).filter(
      (c) => c.score >= 35 && !list.slice(0, 6).some((r) => duplicate(c.work, r.work)),
    );
    for (let slot = 4; slot < 6; slot++) {
      const next = others[0];
      if (next && next.score >= (list[slot]?.score ?? 0)) {
        list.splice(slot, 0, next);
        others.shift();
      }
    }
    return unique(list);
  };
}
