export const UNKNOWN_QUALITY = 0.5;

function normalizedRating(value: unknown) {
  const score = typeof value === 'string' && /^\d+([.]\d+)?$/.test(value) ? Number(value) : value;
  return typeof score === 'number' && Number.isFinite(score) && score >= 0
    ? Math.min(1, score / 100)
    : null;
}

export function qualityScore(value: unknown): number {
  return normalizedRating(value) ?? UNKNOWN_QUALITY;
}

function count(raw: unknown) {
  const n = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function mediaAudience(popularity: unknown, ratings: unknown): number {
  return count(popularity) ?? count(ratings) ?? 0;
}

/** One distribution per medium. Equal audiences share the first rank, as in SQL percent_rank(). */
export function popularityScores(
  audiences: readonly number[],
  lookups: readonly number[] = audiences,
) {
  const sorted = audiences.filter((n) => n > 0).sort((a, b) => a - b);
  const scores = new Map<number, number>();
  let first = 0;
  for (const n of [...new Set(lookups)].filter((n) => n > 0).sort((a, b) => a - b)) {
    while (first < sorted.length && sorted[first]! < n) first++;
    scores.set(n, Math.min(1, first / Math.max(1, sorted.length - 1)));
  }
  return scores;
}

// A removed or locked title must not advance a cross-format result into the first four.
export function similarSlots<T extends { kind: string }>(
  items: T[],
  kind: string,
  limit: number,
): T[] {
  const first = items.filter((item) => item.kind === kind).slice(0, 4);
  if (first.length < 4) return first.slice(0, limit);
  const result = first.slice();
  let same = 0;
  for (const item of items) {
    if (item.kind === kind) {
      if (++same <= 4) continue;
    } else if (result.length >= 6) continue;
    result.push(item);
  }
  return result.slice(0, limit);
}

interface RatingSample {
  id: string;
  kind: string;
  eligible: boolean;
  rating: unknown;
  votes: unknown;
}

interface Quality {
  prior: number;
  priorVotes: number;
  bayesian: number;
  percentile: number;
  quality: number;
}

// Use a midrank for ties, including the case where every title has the same rating.
function midrank(sorted: number[], value: number) {
  function bound(after: boolean) {
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const i = (lo + hi) >>> 1;
      if (sorted[i]! < value || (after && sorted[i] === value)) lo = i + 1;
      else hi = i;
    }
    return lo;
  }
  if (sorted.length < 2) return UNKNOWN_QUALITY;
  return Math.max(0, Math.min(1, (bound(false) + bound(true) - 1) / (2 * (sorted.length - 1))));
}

export function qualityScores(samples: readonly RatingSample[]) {
  const results = new Map<string, Quality>();
  const groups = new Map<string, RatingSample[]>();
  for (const sample of samples) {
    let group = groups.get(sample.kind);
    if (!group) groups.set(sample.kind, (group = []));
    group.push(sample);
  }
  for (const rows of groups.values()) {
    const values = rows.map((row) => ({
      row,
      score: normalizedRating(row.rating),
      votes: count(row.votes) ?? 0,
    }));
    const rated = values
      .filter((v) => v.row.eligible && v.score !== null && v.votes > 0)
      .sort((a, b) => a.votes - b.votes);
    const prior = rated.length
      ? rated.reduce((sum, v) => sum + v.score!, 0) / rated.length
      : UNKNOWN_QUALITY;
    // Q1 sets the half-confidence point independently for each medium.
    const priorVotes = rated[Math.floor((rated.length - 1) / 4)]?.votes ?? 1;
    const adjusted = ({ score, votes }: (typeof values)[number]) =>
      score === null ? prior : prior + (score - prior) * (votes / (votes + priorVotes));
    const distribution = rated.map(adjusted).sort((a, b) => a - b);
    for (const v of values) {
      const bayesian = adjusted(v);
      const percentile =
        v.score === null || !v.votes ? UNKNOWN_QUALITY : midrank(distribution, bayesian);
      results.set(v.row.id, {
        prior,
        priorVotes,
        bayesian,
        percentile,
        quality: 0.6 * bayesian + 0.4 * percentile,
      });
    }
  }
  return results;
}
