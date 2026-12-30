import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { media } from './schema/index.js';
import type { Db } from './index.js';
import {
  mediaAudience,
  popularityScores,
  type MediaKind,
  type LogStatus,
  type RecommendationFeatures,
} from '@trackt/shared';

export interface Signal extends Record<string, unknown> {
  id: string;
  kind: MediaKind;
  title: string;
  genres: string[];
  metadata: Record<string, unknown>;
  source: 'provider' | 'user';
  externalIds: Record<string, string | number>;
  seasonNumber: number | null;
  status: LogStatus | null;
  score: number | null;
  favorite: boolean;
  repeats: number;
  age: number;
}

export async function history(db: Db, userId: string) {
  return db.execute<Signal>(sql`
    WITH watched AS (
      SELECT mp.media_id, max(p.watched_at) AS last_seen
      FROM progress p JOIN media_part mp ON mp.id = p.part_id
      WHERE p.user_id = ${userId} GROUP BY mp.media_id
    ), known AS (
      SELECT media_id FROM user_media WHERE user_id = ${userId}
      UNION SELECT media_id FROM favorite WHERE user_id = ${userId}
      UNION SELECT target_id FROM rating WHERE user_id = ${userId} AND target_type = 'media'
      UNION SELECT media_id FROM watched
    )
    SELECT m.id, m.title, m.kind, m.source, m.genres, u.status, coalesce(u.repeats, 0) AS repeats,
      m.metadata, m.external_ids AS "externalIds", m.season_number AS "seasonNumber",
      r.score::float AS score, f.media_id IS NOT NULL AS favorite,
      CURRENT_DATE - coalesce(greatest(w.last_seen::date, u.finished_at), u.started_at,
        u.updated_at::date, r.updated_at::date, CURRENT_DATE) AS age
    FROM known k JOIN media m ON m.id = k.media_id
    LEFT JOIN watched w ON w.media_id = m.id
    LEFT JOIN user_media u ON u.media_id = m.id AND u.user_id = ${userId}
    LEFT JOIN favorite f ON f.media_id = m.id AND f.user_id = ${userId}
    LEFT JOIN rating r ON r.target_id = m.id AND r.target_type = 'media' AND r.user_id = ${userId}
    WHERE m.deleted_at IS NULL AND m.moderation = 'verified'
    ORDER BY age, m.id
  `);
}

interface Profile {
  kind: MediaKind;
  weight: number;
  genres: Map<string, number>;
  credits: Map<string, number>;
  tags: Map<string, number>;
  traits: Map<string, number>;
}

function names(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((name): name is string => typeof name === 'string' && !!name)
    : [];
}

function contributors(metadata: Signal['metadata']) {
  const people = ['directors', 'studios', 'writers', 'creators', 'authors', 'developers'].flatMap(
    (key) => names(metadata[key]),
  );
  if (Array.isArray(metadata.credits)) {
    for (const entry of metadata.credits) {
      if (
        entry &&
        [
          'Director',
          'Writer',
          'Creator',
          'Story',
          'Story & Art',
          'Original Creator',
          'Author',
          'Developer',
        ].includes(entry.role) &&
        typeof entry.name === 'string'
      )
        people.push(entry.name);
    }
  }
  return [...new Set(people)];
}

function tags(metadata: Signal['metadata']) {
  return names(metadata.tags)
    .slice(0, 10)
    .map((tag) => tag.toLowerCase());
}

function traits(metadata: Signal['metadata']) {
  return ['moods', 'settings', 'universeTypes', 'universes', 'pacing'].flatMap((field) => {
    const values = names(field === 'pacing' ? [metadata[field]] : metadata[field]);
    return [...new Set(values.map((value) => field + '/' + value.toLowerCase()))];
  });
}

function currentFacts(item: RecommendationFeatures, fresh?: RecommendationFeatures) {
  return fresh ? { genres: fresh.genres, metadata: { ...item.metadata, ...fresh.metadata } } : item;
}

const statusWeight: Record<LogStatus, number> = {
  dropped: -2,
  completed: 2,
  paused: 0.25,
  in_progress: 1,
  planned: 0,
};

function signalWeight(row: Signal) {
  if (row.status === 'planned' && !row.favorite && row.score === null) return 0;
  const base = row.status ? statusWeight[row.status] : 1;
  // The recency bonus halves every 60 days, leaving long-term taste intact.
  return (
    (base +
      (row.favorite ? 4 : 0) +
      Math.min(row.repeats, 3) +
      (row.score === null ? 0 : row.score - 6)) *
    (1 + 2 ** (-Math.max(0, row.age) / 60))
  );
}

export function tasteVectors(rows: Signal[], embeddings: ReadonlyMap<string, readonly number[]>) {
  const sums = new Map<
    string,
    { kind: MediaKind; negative: boolean; samples: number; embedding: number[] }
  >();
  for (const row of rows) {
    const vector = embeddings.get(row.id);
    const weight = signalWeight(row);
    if (!vector || !weight) continue;
    const negative = weight < 0;
    const key = row.kind + '/' + negative;
    const group = sums.get(key) ?? {
      kind: row.kind,
      negative,
      samples: 0,
      embedding: new Array<number>(vector.length).fill(0),
    };
    for (const [i, component] of vector.entries()) {
      group.embedding[i] = group.embedding[i]! + component * Math.abs(weight);
    }
    group.samples++;
    sums.set(key, group);
  }
  return [...sums.values()].flatMap((group) => {
    const norm = Math.hypot(...group.embedding);
    if (!norm) return [];
    return [{ ...group, embedding: group.embedding.map((value) => value / norm) }];
  });
}

function emptyProfile(kind: MediaKind): Profile {
  return {
    kind,
    weight: 0,
    genres: new Map<string, number>(),
    credits: new Map<string, number>(),
    tags: new Map<string, number>(),
    traits: new Map<string, number>(),
  };
}

export function tastes(
  rows: Signal[],
  features?: ReadonlyMap<string, RecommendationFeatures>,
  preferredKinds?: readonly MediaKind[] | null,
) {
  const kinds = new Map<MediaKind, Profile>();
  for (const kind of preferredKinds ?? []) kinds.set(kind, emptyProfile(kind));
  for (const row of rows) {
    if (preferredKinds && !kinds.has(row.kind)) continue;
    if (row.status === 'planned' && !row.favorite && row.score === null) continue;
    const profile = kinds.get(row.kind) ?? emptyProfile(row.kind);
    const value = signalWeight(row);
    profile.weight += Math.max(0, value);
    const facts = currentFacts(row, features?.get(row.id));
    for (const trait of traits(facts.metadata)) {
      profile.traits.set(trait, (profile.traits.get(trait) ?? 0) + value);
    }
    for (const genre of facts.genres)
      profile.genres.set(
        genre,
        (profile.genres.get(genre) ?? 0) + value / Math.sqrt(facts.genres.length),
      );
    for (const tag of tags(facts.metadata)) {
      profile.tags.set(tag, (profile.tags.get(tag) ?? 0) + value);
    }
    for (const name of contributors(facts.metadata)) {
      profile.credits.set(name, (profile.credits.get(name) ?? 0) + value);
    }
    kinds.set(row.kind, profile);
  }
  return [...kinds.values()]
    .filter((p) => preferredKinds || p.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .map((profile) => ({
      ...profile,
      preferred: [...profile.genres]
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([g]) => g),
    }));
}

export async function rankedShelf(
  db: Db,
  profile: ReturnType<typeof tastes>[number],
  popular: string[],
  known: Signal[],
  boosts: Map<string, number>,
  sequels: Set<string>,
  features?: ReadonlyMap<string, RecommendationFeatures>,
) {
  const { kind, preferred } = profile;
  const knownTitles = known.map((r) => r.title);
  const relatedIds = [...boosts.keys()];
  const next = [...sequels];
  const matches = preferred.length
    ? sql`${media.genres} && ARRAY[${sql.join(
        preferred.map((g) => sql`${g}`),
        sql`,`,
      )}]::text[]`
    : sql`(0=1)`;
  const rows = await db
    .select({
      id: media.id,
      slug: media.slug,
      title: media.title,
      kind: media.kind,
      year: media.year,
      coverUrl: media.coverUrl,
      seasonNumber: media.seasonNumber,
      status: media.status,
      genres: media.genres,
      metadata: media.metadata,
    })
    .from(media)
    .where(
      and(
        eq(media.kind, kind),
        eq(media.moderation, 'verified'),
        isNull(media.deletedAt),
        known.length ? sql`${media.id} NOT IN ${known.map((r) => r.id)}` : undefined,
        sql`((coalesce(${media.seasonNumber},1)<=1 ${known.length ? sql`AND ${media.title} NOT IN ${knownTitles}` : sql``})
        ${next.length ? sql`OR ${media.id} IN ${next}` : sql``})`,
        sql`NOT EXISTS (SELECT 1 FROM unnest(${media.genres}) g WHERE lower(g) IN ('ecchi','hentai'))`,
      ),
    )
    .orderBy(
      desc(relatedIds.length ? sql`${media.id} IN ${relatedIds}` : sql`(0=1)`),
      desc(popular.length ? sql`${media.id} IN ${popular}` : sql`(0=1)`),
      desc(matches),
      desc(sql`${media.coverUrl} IS NOT NULL`),
      sql`${media.year} DESC NULLS LAST`,
      media.id,
    )
    .limit(300);
  const shelfRank = new Map(popular.map((id, i) => [id, 1 / (1 + i)]));
  const audience = rows.map(({ metadata }) =>
    mediaAudience(metadata.providerPopularity, metadata.ratingCount),
  );
  const reach = popularityScores(audience);
  const ranked = rows.map((row, index) => {
    const item = { ...row, ...currentFacts(row, features?.get(row.id)) };
    return {
      item,
      score:
        tasteScore(profile, item) +
        (reach.get(audience[index]!) ?? 0) +
        (boosts.get(item.id) ?? 0) +
        (item.coverUrl ? 1 : 0) +
        (shelfRank.get(item.id) ?? 0),
    };
  });
  return ranked.sort((a, b) => b.score - a.score).map(({ item }) => item);
}

export function tasteScore(profile: Profile, item: Pick<Signal, 'genres' | 'metadata'>) {
  const values = traits(item.metadata);
  const semantic =
    values.reduce((sum, key) => sum + (profile.traits.get(key) ?? 0), 0) /
    Math.sqrt(values.length || 1);
  const affinity =
    item.genres.reduce((n, g) => n + (profile.genres.get(g) ?? 0), 0) /
    Math.sqrt(item.genres.length || 1);
  const people = contributors(item.metadata);
  const creators =
    people.reduce((n, name) => n + (profile.credits.get(name) ?? 0), 0) /
    Math.sqrt(people.length || 1);
  const themes = tags(item.metadata);
  const thematic =
    themes.reduce((n, tag) => n + (profile.tags.get(tag) ?? 0), 0) / Math.sqrt(themes.length || 1);
  return affinity + creators + thematic + semantic;
}
