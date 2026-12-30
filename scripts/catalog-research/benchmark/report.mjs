import { readFileSync } from 'node:fs';
import { methods as defaults, sharedWord } from './ranking.mjs';

export function analyze(report) {
  const { methods = defaults, cases, summary, review, works } = report;
  const fixed = cases.filter((c) => c.references.length);
  const referenceCount = fixed.flatMap((c) => c.references).length;
  const fromProvider = fixed.flatMap((c) =>
    c.references.filter((id) => c.provider.includes(id)),
  ).length;
  const scored = cases.filter(
    (c) =>
      review[c.id] &&
      methods.every(
        (method) =>
          c[method].length === 6 &&
          c[method].every((id) => Number.isInteger(review[c.id].ratings[id])),
      ),
  );
  for (const c of scored) {
    c.points = Object.fromEntries(
      methods.map((method) => [
        method,
        c[method].reduce((sum, id) => sum + review[c.id].ratings[id], 0),
      ]),
    );
  }
  for (const method of methods) {
    summary[method].points = scored.reduce((sum, c) => sum + c.points[method], 0);
    summary[method].supplierHits = fixed.flatMap((c) =>
      c[method].filter((id) => c.references.includes(id) && c.provider.includes(id)),
    ).length;
  }
  const titleCheck = fixed.every((c) => c.control && c.noTitle)
    ? ['control', 'noTitle'].map((method) => {
        const pairs = fixed.flatMap((c) => c[method].map((id) => [c, id]));
        return {
          slots: pairs.length,
          shared: pairs.filter(([c, id]) => sharedWord(works[c.id].title, works[id].title)).length,
          hits: pairs.filter(([c, id]) => c.references.includes(id)).length,
        };
      })
    : null;
  return {
    ...report,
    referenceCount,
    fromProvider,
    scored: scored.length,
    titleCheck,
    methods,
  };
}

export function render(data) {
  const template = readFileSync(new URL('report.html', import.meta.url), 'utf8');
  return template.replace('<!--RESULTS-->', () => JSON.stringify(data).replaceAll('<', '\\u003c'));
}
