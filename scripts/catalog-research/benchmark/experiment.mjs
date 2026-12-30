import { select } from './weighted.mjs';

export const methods = ['A', 'B', 'C', 'D'];
export const fields = ['global', 'story', 'themes', 'mood', 'world'];

export function adjust(byKind, quality) {
  for (const rows of byKind.values()) {
    const sorted = rows.filter((r) => r.audience > 0).sort((a, b) => a.audience - b.audience);
    let first = 0;
    for (const [i, row] of sorted.entries()) {
      if (i && sorted[i - 1].audience !== row.audience) first = i;
      row.percentile = first / Math.max(1, sorted.length - 1);
    }
  }
  return (parts, row) => {
    parts.audience = 8 * (row.percentile ?? 0);
    parts.rating =
      5 *
      (quality
        ? quality.get(row.id).quality
        : row.search_score == null
          ? 0.5
          : Number(row.search_score) / 100);
    parts.game = row.kind === 'game';
    parts.provider *= 10 / 13;
    parts.universe /= 2;
    parts.themes *= row.kind === 'game' ? 10 / 15 : 22 / 30;
    parts.genres *= row.kind === 'game' ? 7 / 13 : 15 / 18;
    parts.setting *= 4 / 5;
    parts.world *= 3 / 5;
    parts.direct =
      (20 *
        (parts.themes +
          parts.genres +
          parts.mood +
          parts.setting +
          parts.world +
          parts.pacing +
          parts.gameplay)) /
      56;
  };
}

// Map cosines to the empirical distribution of the points they replace.
// Ties share the mean so a repeated text cannot win by UUID.
export function calibrate(rows, field, points) {
  const valid = rows
    .filter((r) => Number.isFinite(r.cos[field]))
    .sort((a, b) => a.cos[field] - b.cos[field]);
  const values = valid.map((r) => points(r.parts)).sort((a, b) => a - b);
  for (let i = 0; i < valid.length;) {
    let j = i + 1;
    while (j < valid.length && valid[j].cos[field] === valid[i].cos[field]) j++;
    let sum = 0;
    for (let k = i; k < j; k++) sum += values[k];
    for (let k = i; k < j; k++) valid[k].scaled[field] = sum / (j - i);
    i = j;
  }
}

export function breakdown({ parts, scaled }, method) {
  const { direct, themes, mood, setting, world, game, ...shared } = parts;
  if (method === 'A+')
    return {
      ...shared,
      themes: themes * (game ? 13 / 10 : 25 / 22),
      genres: shared.genres * (game ? 9 / 7 : 17 / 15),
      mood: mood * 1.2,
      environment: (setting * 5) / 4 + (world * 4) / 3,
      pacing: shared.pacing * 1.5,
      content: (scaled.story ?? direct) / 2,
    };
  const multi = method === 'D';
  const content = method === 'B' ? scaled.global : method === 'A' ? undefined : scaled.story;
  return {
    ...shared,
    themes: multi ? (scaled.themes ?? themes) : themes,
    mood: multi ? (scaled.mood ?? mood) : mood,
    environment: multi ? (scaled.world ?? setting + world) : setting + world,
    content: content ?? direct,
  };
}

export function rankExperiment(rows, current, pinnedOnly = false) {
  const versions = pinnedOnly ? ['A', 'A+', 'C'] : methods;
  for (const row of rows) row.scaled = {};
  calibrate(rows, 'global', (p) => p.direct);
  calibrate(rows, 'story', (p) => p.direct);
  calibrate(rows, 'themes', (p) => p.themes);
  calibrate(rows, 'mood', (p) => p.mood);
  calibrate(rows, 'world', (p) => p.setting + p.world);
  const free = {},
    pinned = {},
    selected = new Set();
  for (const method of versions) {
    for (const row of rows) {
      row.score = Object.values(breakdown(row, method)).reduce((a, b) => a + b, 0);
      if (!Number.isFinite(row.score) || row.score < 0 || row.score > 100.0001)
        throw Error('Invalid score for ' + row.id);
    }
    const result = select(rows, {}, current);
    if (!pinnedOnly) free[method] = result.weighted;
    pinned[method] = result.anchored;
    for (const id of [...(free[method] ?? []), ...result.anchored]) selected.add(id);
  }
  const scores = Object.fromEntries(
    rows
      .filter((r) => selected.has(r.id))
      .map((r) => [
        r.id,
        {
          cos: r.cos,
          points: Object.fromEntries(versions.map((m) => [m, breakdown(r, m)])),
        },
      ]),
  );
  return { free, pinned, scores };
}

export function evaluateTail(cases) {
  const summary = {};
  const discount = (i) => 1 / Math.log2(i + 2);
  for (const method of ['A', 'A+', 'C']) {
    let sum = 0,
      measured = 0,
      found = 0,
      remaining = 0;
    for (const c of cases) {
      if (c.demo || !c.references.length) continue;
      const list = c.pinned[method];
      const refs = c.references.filter((id) => !list.slice(0, 2).includes(id));
      if (!refs.length) continue;
      const ideal = refs.slice(0, 4).reduce((s, _, i) => s + discount(i), 0);
      remaining += refs.length;
      for (const [i, id] of list.slice(2, 6).entries()) {
        if (!refs.includes(id)) continue;
        sum += discount(i) / ideal;
        found++;
      }
      measured++;
    }
    summary[method] = { ndcg: measured ? sum / measured : 0, measured, found, remaining };
  }
  return summary;
}
