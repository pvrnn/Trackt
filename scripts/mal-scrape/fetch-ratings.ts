import { appendFile, mkdir, readFile } from 'node:fs/promises';
import {
  createAniListClient,
  ANILIST_MAX_PER_PAGE,
  ANILIST_REQUESTS_PER_MINUTE,
} from './anilist.ts';

const cache = new URL('../../data/recommendation-benchmark/anilist-ratings.jsonl', import.meta.url);
await mkdir(new URL('.', cache), { recursive: true });
const ids = new Set<number>();
for (const kind of ['anime', 'manga']) {
  const path = new URL('../../apps/catalog/seed/top-' + kind + '-anilist.json', import.meta.url);
  for (const m of JSON.parse(await readFile(path, 'utf8')).catalog_media) {
    const id = m.externalIds.anilist;
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid AniList ID');
    ids.add(id);
  }
}
await appendFile(cache, '');
for (const line of (await readFile(cache, 'utf8')).split('\n'))
  if (line) ids.delete(JSON.parse(line).id);
// AniList charges one request per Page field, including aliased pages.
const pages = 5;
const client = createAniListClient({
  spacingMs: Math.ceil((pages * 60000) / ANILIST_REQUESTS_PER_MINUTE) + 100,
  onWarn: console.warn,
});
type Entry = {
  id: number;
  type: string;
  averageScore: number | null;
  meanScore: number | null;
  popularity: number | null;
  stats: { scoreDistribution: { score: number; amount: number }[] };
};
const remaining = [...ids];
const batchSize = pages * ANILIST_MAX_PER_PAGE;
for (let i = 0; i < remaining.length; i += batchSize) {
  const batch = remaining.slice(i, i + batchSize);
  const parts = [];
  for (let j = 0; j < batch.length; j += ANILIST_MAX_PER_PAGE) {
    parts.push(
      `p${j}: Page(perPage:${ANILIST_MAX_PER_PAGE}){
        media(id_in:[${batch.slice(j, j + ANILIST_MAX_PER_PAGE).join(',')}]) {
          id type averageScore meanScore popularity stats { scoreDistribution { score amount } }
        }
      }`,
    );
  }
  const { data, errors } = await client.query<Record<string, { media: Entry[] }>>(
    '{' + parts.join(' ') + '}',
  );
  if (!data || errors?.length) throw new Error(JSON.stringify(errors));
  const rows = Object.values(data).flatMap((page) => page.media);
  const seen = new Set<number>();
  for (const row of rows) {
    if (!batch.includes(row.id) || seen.has(row.id)) throw new Error('Invalid response');
    seen.add(row.id);
  }
  if (!seen.size) throw new Error('Empty batch');
  const fetchedAt = new Date().toISOString();
  await appendFile(cache, rows.map((row) => JSON.stringify({ ...row, fetchedAt }) + '\n').join(''));
  console.log(
    i + batch.length,
    remaining.length,
    'missing',
    batch.filter((id) => !seen.has(id)),
  );
}
