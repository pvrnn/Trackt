import assert from 'node:assert/strict';

const catalog = process.argv[2] ?? 'http://localhost:3002';
const examples = {
  movie: ['Interstellar', '8d02380f-2f2e-5bc6-ae65-0227f014b891'],
  series: ['Dark', '1e0dc134-bd15-5639-91b7-f6003a0dd9e4'],
  game: ['The Witcher 3', '33476b37-8651-5638-bdff-a27dae7a283a'],
  anime: ['Death Note', '4cbd5288-266b-578c-a19f-5b333f16b9be'],
  manga: ['One Piece', '2fd4f720-553f-5bd6-be6f-b273320f990b'],
  webtoon: ['Tower of God', '0c1dadeb-6e29-5748-9de7-d497254172f6'],
};

for (const [kind, [title, id]] of Object.entries(examples)) {
  for (const mode of ['provider', 'hybrid']) {
    const url = new URL('/v1/catalog/recommendations', catalog);
    url.search = new URLSearchParams({ mode, id, limit: '6' }).toString();
    const start = performance.now();
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    assert(response.ok, `${title} HTTP ${response.status}`);
    const { results, source } = await response.json();
    const ms = Math.round(performance.now() - start);
    assert(results.length <= 6 && results.every((work) => work.id !== id));
    assert.equal(new Set(results.map((work) => work.id)).size, results.length);
    if (mode === 'hybrid') {
      assert(source && results.length, `Missing hybrid results for ${title}`);
      assert(results.every((work) => (work.seasonNumber ?? 1) <= 1));
      assert.equal(
        new Set(results.map((work) => work.title.trim().toLowerCase())).size,
        results.length,
      );
    }
    console.log(
      JSON.stringify({ kind, title, mode, ms, titles: results.map((work) => work.title) }),
    );
  }
}
