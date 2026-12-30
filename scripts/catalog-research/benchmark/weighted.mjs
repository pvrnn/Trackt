const counterpart = { movie: 'series', series: 'movie', manga: 'anime', anime: 'manga' };

function overlap(a, b) {
  return a.length && b.length
    ? a.filter((v) => b.includes(v)).length / Math.sqrt(a.length * b.length)
    : 0;
}

export function evidence(s, m) {
  const games = s.kind === 'game';
  const tags = overlap(s.tags, m.tags);
  const genre = overlap(s.genres, m.genres);
  const universe = overlap(s.universes, m.universes);
  const mood = overlap(s.moods, m.moods);
  const cross = m.kind !== s.kind;
  if (cross) {
    if (counterpart[s.kind] !== m.kind || !genre || !tags) return null;
    if (s.kind === 'movie' || s.kind === 'series') {
      if (!universe) return null;
    } else if (tags < 0.3 || genre < 0.5 || !mood) return null;
  }
  const position = s.listed.indexOf(m.id);
  return {
    themes: (games ? 15 : 30) * tags,
    genres: (games ? 13 : 18) * genre,
    gameplay: games ? 20 * overlap(s.gameplay, m.gameplay) : 0,
    mood: 10 * mood,
    setting: 5 * overlap(s.settings, m.settings),
    world: 5 * overlap(s.universe_types, m.universe_types),
    pacing: s.pacing && s.pacing === m.pacing ? 2 : 0,
    universe: 2 * universe,
    provider: position < 0 ? 0 : 13 / (1 + position / 16),
    audience: 5 * Math.min(1, Math.log1p(m.audience) / Math.log(10000)),
  };
}

function compare(a, b) {
  return b.score - a.score || a.id.localeCompare(b.id);
}

function lineup(rows, priority) {
  const titles = new Set();
  const keys = new Set();
  const same = [];
  for (const row of [...priority, ...rows]) {
    if (row.cross || titles.has(row.title) || (row.key && keys.has(row.key))) continue;
    same.push(row);
    titles.add(row.title);
    if (row.key) keys.add(row.key);
    if (same.length === 6) break;
  }
  const ids = same.map((r) => r.id);
  const next = rows.find((r) => r.cross && !titles.has(r.title));
  if (same.length >= 5 && next && next.score >= Math.max(35, same[5]?.score ?? 0)) {
    ids[5] = next.id;
  }
  return { ids, same: same.map((r) => r.id) };
}

export function select(candidates, graph, current) {
  const rows = candidates.filter((r) => !graph[r.id]?.length).sort(compare);
  const priority = current.map((id) => rows.find((r) => r.id === id)).filter(Boolean);
  const { ids: weighted, same: strict } = lineup(rows, []);
  const pinned = lineup(priority, []).same.slice(0, 2);
  const { ids: anchored, same: anchoredStrict } = lineup(
    rows,
    priority.filter((r) => pinned.includes(r.id)),
  );
  return { strict, weighted, anchored, anchoredStrict, pinned };
}

export function exclude(source, row, related) {
  if (related.has(row.id) || source.title === row.title || (source.key && source.key === row.key))
    return true;
  return (
    !!overlap(source.universes, row.universes) &&
    (row.title.startsWith(source.title + ':') || source.title.startsWith(row.title + ':'))
  );
}

export async function prepare(sql, ids, { adjust, exhaustive = false } = {}) {
  const rows = await sql`
    select id,kind,lower(trim(title)) as title,genres,tags,moods,settings,universe_types,universes,
      season_number, metadata->>'pacing' as pacing, search_score,
      coalesce(metadata->'gameplayMechanics','[]') as gameplay,
      case kind
        when 'series' then 'tv:' || (external_ids->>'tmdb')
        when 'game' then 'steam:' || (external_ids->>'steam')
        when 'movie' then 'collection:' || (metadata->'collection'->>'provider') || ':' || (metadata->'collection'->>'id')
      end as key,
      case when search_popularity ~ '^[0-9]+$' then search_popularity::float
           when search_rating_count ~ '^[0-9]+$' then search_rating_count::float else 0 end as audience
    from catalog_media where deleted_at is null and
      (id in ${sql(ids)} or (coalesce(season_number,1)<=1 and not genres && array['ecchi','hentai']))
  `;
  const sources = new Map(rows.filter((r) => ids.includes(r.id)).map((r) => [r.id, r]));
  const byKind = Map.groupBy(
    rows.filter(
      (r) => (r.season_number ?? 1) <= 1 && !r.genres.some((g) => ['ecchi', 'hentai'].includes(g)),
    ),
    (r) => r.kind,
  );
  const adjustParts = adjust?.(byKind);
  return async function shortlist(id, listed, neighbors) {
    const source = { ...sources.get(id), listed: listed ?? [] };
    const edges = await sql`select to_id as target from catalog_media_relation where from_id=${id}
      union select from_id from catalog_media_relation where to_id=${id}`;
    const related = new Set(edges.map((r) => r.target));
    const pool = [];
    for (const kind of [source.kind, counterpart[source.kind]].filter(Boolean)) {
      const cross = kind !== source.kind;
      const candidates = [];
      for (const row of byKind.get(kind) ?? []) {
        if (exclude(source, row, related)) continue;
        const parts = evidence(source, row);
        if (!parts) continue;
        adjustParts?.(parts, row);
        const score = Object.values(parts).reduce((a, b) => a + b, 0);
        candidates.push({ id: row.id, title: row.title, key: row.key, cross, score, parts });
      }
      if (exhaustive) {
        pool.push(...candidates);
        continue;
      }
      const keep = new Set([...source.listed, ...neighbors]);
      pool.push(
        ...candidates
          .sort(compare)
          .filter((r, i) => i < (cross ? 25 : 100) || (!cross && keep.has(r.id))),
      );
    }
    if (exhaustive) return pool;
    const cosine = await sql`select m.media_id, 1-(m.embedding <=> s.embedding) as similarity
      from catalog_media_embedding s join catalog_media_embedding m on m.model=s.model
      where s.media_id=${id} and m.media_id in ${sql(pool.map((r) => r.id))}`;
    const scores = new Map(cosine.map((r) => [r.media_id, r.similarity]));
    for (const row of pool) {
      // Stretch the narrow E5 cosine range, capping its contribution at ten points.
      row.parts.vector = 10 * Math.max(0, Math.min(1, (scores.get(row.id) - 0.75) / 0.2));
      row.score += row.parts.vector;
      if (!Number.isFinite(row.score)) throw new Error('Invalid score for ' + row.id);
    }
    return pool;
  };
}
