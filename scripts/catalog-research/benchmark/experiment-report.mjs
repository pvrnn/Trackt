import { readFileSync } from 'node:fs';

export function renderExperiment(data) {
  return readFileSync(new URL('four.html', import.meta.url), 'utf8').replace('<!--DATA-->', () =>
    JSON.stringify(data).replaceAll('<', '\\u003c'),
  );
}
