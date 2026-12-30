import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  mediaSlug,
  type CatalogPicks,
  tasteClusters,
  vectorAffinity,
  mediaAudience,
  popularityScores,
  qualityScores,
  type MediaKind,
  type Picks,
  type RecommendationFeatures,
  type SearchResult,
} from '@trackt/shared';
import { media, mediaEmbedding } from './schema/index.js';
import type { Db } from './index.js';
import { tastes, tasteScore, tasteVectors, type Signal } from './picks.js';

export interface PickWork extends RecommendationFeatures {
  card: SearchResult;
  vector?: number[];
  targets: string[];
}

export async function pickInventory(db: Db, kind: MediaKind) {
  const rows = await db
    .select({
      id: media.id,
      kind: media.kind,
      slug: media.slug,
      title: media.title,
      year: media.year,
      coverUrl: media.coverUrl,
      seasonNumber: media.seasonNumber,
      status: media.status,
      genres: media.genres,
      metadata: media.metadata,
      snapshot: mediaEmbedding.pickFeatures,
      model: mediaEmbedding.model,
      embedding: sql<string | null>`array_to_json(${mediaEmbedding.embedding})::text`,
    })
    .from(media)
    .leftJoin(mediaEmbedding, eq(media.id, mediaEmbedding.mediaId))
    .where(and(eq(media.kind, kind), eq(media.moderation, 'verified'), isNull(media.deletedAt)))
    .orderBy(media.id);
  const model = rows.find((r) => r.model)?.model;
  return rows.map(
    ({ genres, metadata, snapshot, embedding, model: version, ...card }): PickWork => {
      return {
        card: { ...card, description: null },
        genres: snapshot?.genres ?? genres,
        metadata: { ...metadata, ...snapshot?.metadata },
        targets: snapshot?.targets ?? [],
        vector: embedding && model === version ? JSON.parse(embedding) : undefined,
      };
    },
  );
}

interface Candidate {
  id: string;
  work: PickWork;
  quality: number;
  abovePrior: boolean;
  popularity: number;
  affinity: number;
  semantic: number | null;
  proximity: number;
  because: number;
  different: boolean;
  score: number;
}

function relative(items: Candidate[], signal: (x: Candidate) => number) {
  const sorted = [...items].sort((a, b) => signal(a) - signal(b));
  const result = new Map<string, number>();
  for (let i = 0, j; i < sorted.length; i = j) {
    j = i + 1;
    while (j < sorted.length && signal(sorted[i]!) === signal(sorted[j]!)) j++;
    const rank = sorted.length === 1 ? 0.5 : (i + j - 1) / (2 * (sorted.length - 1));
    for (let k = i; k < j; k++) result.set(sorted[k]!.id, rank);
  }
  return result;
}

const by = (score: (x: Candidate) => number) => (a: Candidate, b: Candidate) =>
  score(b) - score(a) || b.score - a.score || a.id.localeCompare(b.id);

export function pickSources(rows: Signal[]) {
  return rows
    .filter(
      (r) =>
        r.status !== 'dropped' &&
        (r.score === null || r.score >= 7) &&
        (r.status === 'completed' || r.favorite || (r.score ?? 0) >= 7),
    )
    .sort(
      (a, b) =>
        Number(b.favorite) - Number(a.favorite) || (b.score ?? 0) - (a.score ?? 0) || a.age - b.age,
    );
}

export function hybridCandidates(
  kind: MediaKind,
  inventory: PickWork[],
  history: Signal[],
  popular: string[],
  boosts: ReadonlyMap<string, number>,
  sequels: ReadonlySet<string>,
  catalog?: CatalogPicks,
) {
  const known = history.filter((x) => x.kind === kind);
  const seen = new Set(known.map((x) => x.id));
  const titles = new Set(known.map((x) => x.title.trim().toLowerCase()));
  const facts = new Map<string, RecommendationFeatures & { targets: string[] }>(
    inventory.map((x) => [x.card.id, x]),
  );
  const central = new Map(catalog?.candidates.map((x) => [x.id, x]));
  for (const source of catalog?.sources ?? []) facts.set(source.id, source);
  const vectors = new Map(
    inventory.flatMap((x) => (x.vector ? [[x.card.id, x.vector] as const] : [])),
  );
  const profile = tastes(known, facts, [kind])[0]!;
  const sources = pickSources(known);
  const liked = sources.filter((x) => x.favorite || (x.score ?? 0) >= 8);
  const anchor = liked[0];
  const reference = anchor ? tastes([anchor], facts, [kind])[0] : undefined;
  const neighbors = new Map<string, number>();
  const anchored = new Set<string>();
  for (const source of sources.slice(0, 20)) {
    facts.get(source.id)?.targets.forEach((id, i) => {
      if (source === anchor) anchored.add(id);
      neighbors.set(id, Math.max(neighbors.get(id) ?? 0, 1 / (1 + i / 3)));
    });
  }
  const groups = tasteVectors(known, vectors);
  const negative = groups.find((g) => g.negative)?.embedding;
  const positive = groups.find((g) => !g.negative)?.embedding;
  const centers = tasteClusters(
    liked.flatMap((x) => {
      const vector = vectors.get(x.id);
      return vector ? [{ id: x.id, vector }] : [];
    }),
  ).map((g) => g.vector);
  if (!centers.length && positive) centers.push(positive);

  const quality = catalog
    ? null
    : qualityScores(
        inventory.map(({ card, metadata, genres }) => ({
          id: card.id,
          kind,
          eligible: (card.seasonNumber ?? 1) <= 1 && !adult(genres),
          rating: metadata.ratingMean ?? metadata.providerScore,
          votes: metadata.ratingCount,
        })),
      );
  const audience = catalog
    ? []
    : inventory.map((x) => mediaAudience(x.metadata.providerPopularity, x.metadata.ratingCount));
  const reach = popularityScores(audience);
  const mostPopular = new Set(popular);
  const candidates: Candidate[] = [];
  for (const [i, work] of inventory.entries()) {
    const { card, genres, metadata, vector } = work;
    const { id, title, seasonNumber } = card;
    if (
      seen.has(id) ||
      adult(genres) ||
      (!sequels.has(id) && ((seasonNumber ?? 1) > 1 || titles.has(title.trim().toLowerCase())))
    )
      continue;
    const affinity = tasteScore(profile, work);
    const stats = central.get(id);
    const semantic = stats
      ? stats.semantic
      : vector && centers.length
        ? Math.max(...centers.map((c) => vectorAffinity(vector, c, negative)))
        : null;
    const proximity = Math.max(neighbors.get(id) ?? 0, (boosts.get(id) ?? 0) / 12);
    const because = reference
      ? (anchored.has(id) ? 1 : 0) + tasteScore(reference, work) / Math.max(1, reference.weight)
      : 0;
    const different =
      genres.some(
        (g) => !profile.preferred.slice(0, 3).includes(g) && (profile.genres.get(g) ?? 0) >= 0,
      ) &&
      !(
        Array.isArray(metadata.universes) &&
        metadata.universes.some(
          (u) => typeof u === 'string' && profile.traits.has('universes/' + u.toLowerCase()),
        )
      );
    candidates.push({
      id,
      work,
      affinity,
      semantic,
      proximity,
      because,
      different,
      quality: stats?.quality ?? quality!.get(id)!.bayesian,
      abovePrior:
        stats?.abovePrior ??
        (Number(metadata.ratingCount) > 0 &&
          (metadata.ratingMean ?? metadata.providerScore) != null &&
          quality!.get(id)!.bayesian >= quality!.get(id)!.prior),
      popularity: stats?.popularity ?? reach.get(audience[i]!) ?? 0,
      score: 0,
    });
  }
  const metadataRank = relative(candidates, (x) => x.affinity);
  const vectorRank = relative(
    candidates.filter((x) => x.semantic !== null),
    (x) => x.semantic!,
  );
  for (const x of candidates) {
    const penalty = x.affinity < 0 ? Math.min(0.2, -x.affinity / Math.max(1, profile.weight)) : 0;
    x.score =
      0.35 * x.quality +
      0.3 * metadataRank.get(x.id)! +
      0.2 * x.popularity +
      0.1 * (vectorRank.get(x.id) ?? 0.5) +
      0.05 * x.proximity -
      penalty;
  }
  const result = (items: Candidate[]) => ({
    kind,
    preferred: profile.preferred,
    anchor: anchor?.title,
    personal: profile.weight > 0,
    candidates: items.sort(by((x) => x.score)),
  });
  if (catalog) return result(candidates);
  const pool = new Set<Candidate>();
  function add(items: Candidate[], size: number, score: (x: Candidate) => number) {
    for (const c of items.sort(by(score)).slice(0, size)) pool.add(c);
  }
  const relevant = candidates.filter(
    (x) => !profile.preferred.length || x.work.genres.some((g) => profile.preferred.includes(g)),
  );
  add(
    candidates.filter((x) => x.affinity > 0),
    200,
    (x) => x.affinity,
  );
  add(
    candidates.filter((x) => x.semantic !== null),
    150,
    (x) => x.semantic!,
  );
  add(
    relevant.filter((x) => x.abovePrior),
    100,
    (x) => x.quality,
  );
  add([...relevant], 100, (x) => x.popularity);
  add(
    candidates.filter((x) => x.proximity > 0 || x.because > 0),
    100,
    (x) => x.proximity + Math.min(1, x.because) * 0.25,
  );
  for (const x of candidates) if (mostPopular.has(x.id) || sequels.has(x.id)) pool.add(x);
  if (pool.size < 50) add([...candidates], 50, (x) => x.score);
  return result([...pool]);
}

export function rankCatalogPicks(kind: MediaKind, rows: Signal[], catalog: CatalogPicks) {
  const sequels = new Set<string>();
  const works = catalog.candidates.map(
    ({ id, title, year, status, seasonNumber, coverUrl, genres, metadata }) => {
      if (catalog.graph[id]?.length) sequels.add(id);
      return {
        card: {
          id,
          title,
          kind,
          year,
          status,
          seasonNumber,
          coverUrl,
          description: null,
          slug: mediaSlug(title, year),
        },
        genres,
        metadata,
        targets: [],
      };
    },
  );
  return hybridCandidates(kind, works, rows, [], new Map(), sequels, catalog);
}

function adult(genres: string[]) {
  return genres.some((g) => ['ecchi', 'hentai'].includes(g.toLowerCase()));
}

export function pickShelves(pool: ReturnType<typeof hybridCandidates>, eligible: Candidate[]) {
  const { kind, preferred, personal, anchor } = pool;
  const shelves: Picks['shelves'] = [];
  const titles = new Set<string>();
  const ranked = eligible.filter((x) => {
    const title = x.work.card.title.trim().toLowerCase();
    if (titles.has(title)) return false;
    titles.add(title);
    return true;
  });
  function add(
    type: NonNullable<Picks['shelves'][number]['type']>,
    items: Candidate[],
    genre: string | null = null,
  ) {
    if (!items.length) return;
    shelves.push({
      kind,
      type,
      genre,
      ...(type === 'because' ? { sourceTitle: anchor } : {}),
      items: items.slice(0, 50).map((x) => x.work.card),
    });
  }
  add('top', ranked);
  if (!personal) return shelves;
  if (anchor) add('because', ranked.filter((x) => x.because > 0).sort(by((x) => x.because)));
  add(
    'gems',
    ranked
      .filter((x) => x.abovePrior && x.popularity < 0.5 && x.affinity > 0)
      .sort(by((x) => x.quality)),
  );
  add(
    'popular',
    ranked.filter((x) => x.affinity > 0 && x.popularity >= 0.5).sort(by((x) => x.popularity)),
  );
  for (const genre of preferred.slice(0, 2))
    add(
      'genre',
      ranked.filter((x) => x.work.genres.includes(genre)),
      genre,
    );
  add('explore', ranked.filter((x) => x.different && x.affinity >= 0).sort(by((x) => x.quality)));
  return shelves;
}
