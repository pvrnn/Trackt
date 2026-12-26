import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENRICHMENT_DIR = dirname(fileURLToPath(import.meta.url));
export const CATALOG_RESEARCH_DIR = resolve(ENRICHMENT_DIR, '..');
export const REPO_ROOT = resolve(ENRICHMENT_DIR, '../../..');
export const DEFAULT_SEED_DIR = resolve(REPO_ROOT, 'apps/catalog/seed');
export const DEFAULT_PATCH_PATH = resolve(CATALOG_RESEARCH_DIR, 'enrichment-patch.jsonl');
export const DEFAULT_REPORT_PATH = resolve(CATALOG_RESEARCH_DIR, 'enrichment-report.md');

export const BATCH_SIZE = 200;
export const PILOT_SIZE = 20;
export const KIND_ORDER = ['movie', 'series', 'anime', 'manga', 'webtoon', 'game'];
export const IDENTITY_PROVIDER = {
  movie: 'tmdb',
  series: 'tmdb',
  anime: 'anilist',
  manga: 'anilist',
  webtoon: 'anilist',
  game: 'igdb',
};

export const SEED_FILES = [
  { name: 'top-movies-tmdb.json', kinds: ['movie'], priority: { movie: 0 } },
  { name: 'top-series-tmdb.json', kinds: ['series'], priority: { series: 0 } },
  {
    name: 'top-anime-anilist.json',
    kinds: ['anime', 'manga', 'webtoon'],
    priority: { anime: 0, manga: 2, webtoon: 2 },
  },
  {
    name: 'top-manga-anilist.json',
    kinds: ['anime', 'manga', 'webtoon'],
    priority: { anime: 1, manga: 0, webtoon: 0 },
  },
  { name: 'top-games-igdb.json', kinds: ['game'], priority: { game: 0 } },
];

export const RELATION_TYPES = ['sequel', 'adaptation', 'spinoff', 'related', 'remake'];
export const STRONG_RELATIONS = new Set(['sequel', 'adaptation', 'spinoff', 'remake']);
export const CARRIER_SEED = 'top-series-tmdb.json';

export function argValue(argv, flag, fallback) {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] : fallback;
}

export function workPaths(seedDir = DEFAULT_SEED_DIR) {
  const workDir = resolve(seedDir, 'enrichment');
  return {
    workDir,
    inventoryPath: resolve(workDir, 'inventory.jsonl'),
    relationsBeforePath: resolve(workDir, 'relations-before.jsonl'),
    indexPath: resolve(workDir, 'catalog-index.json'),
    manifestPath: resolve(workDir, 'manifest.json'),
    coveragePath: resolve(workDir, 'coverage-before.json'),
    batchesDir: resolve(workDir, 'batches'),
    pilotsDir: resolve(workDir, 'pilots'),
    resultsDir: resolve(workDir, 'results'),
    cacheDir: resolve(workDir, 'cache'),
    reportsDir: resolve(workDir, 'reports'),
  };
}
