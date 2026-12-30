export const methods = ['current', 'vector', 'combined'];

export function fuse(current, vector) {
  const score = new Map();
  for (const list of [current, vector]) {
    list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (3 + i + 1)));
  }
  // Stable sort favors the current list on equal scores.
  return [...score.keys()].sort((a, b) => score.get(b) - score.get(a));
}

export function rank(order, titles, graph) {
  const seen = new Set();
  return order
    .filter((id) => {
      const title = titles.get(id).trim().toLowerCase();
      if (seen.has(title) || graph[id]?.length) return false;
      seen.add(title);
      return true;
    })
    .slice(0, 6);
}

export function summarize(cases, columns = methods) {
  const fixed = cases.filter((c) => c.references.length);
  const hits = (c, method) => c[method].filter((id) => c.references.includes(id)).length;
  return Object.fromEntries(
    columns.map((method) => {
      const ids = cases.flatMap((c) => c[method]);
      return [
        method,
        {
          slots: ids.length,
          full: cases.filter((c) => c[method].length === 6).length,
          distinct: new Set(ids).size,
          found: fixed.reduce((n, c) => n + hits(c, method), 0),
          hitCases: fixed.filter((c) => hits(c, method)).length,
          first: fixed.filter((c) => c.references.includes(c[method][0])).length,
          sharedWithCurrent: cases.reduce(
            (n, c) => n + c[method].filter((id) => c.current.includes(id)).length,
            0,
          ),
        },
      ];
    }),
  );
}

export function sharedWord(source, target) {
  const skip = new Set('the and for from with les des une that this'.split(' '));
  const terms = (title) =>
    (title.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? []).filter((term) => !skip.has(term));
  const words = new Set(terms(source));
  return terms(target).some((term) => words.has(term));
}
