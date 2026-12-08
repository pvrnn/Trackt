import { describe, expect, it } from 'vitest';
import { loadNewsroomEnv, NewsroomEnvValidationError } from '../src/env.js';

const TOKEN = 'a-token-of-sixteen-chars';

describe('loadNewsroomEnv', () => {
  it('refuses to start without a catalog admin token', () => {
    expect(() => loadNewsroomEnv({})).toThrow(NewsroomEnvValidationError);
  });

  it('defaults to a real run of the most important stories, watching this year’s games', () => {
    const env = loadNewsroomEnv({ CATALOG_ADMIN_TOKEN: TOKEN }, new Date('2026-12-08T00:00:00Z'));
    expect(env).toMatchObject({
      catalogUrl: 'http://localhost:3002',
      dryRun: false,
      minImportance: 4,
      steamIntervalHours: 6,
      steamMinRatingCount: 500,
      steamFromYear: 2026,
      intervalMinutes: undefined,
    });
  });

  it('reads the dry-run flag and strips a trailing slash from the catalog URL', () => {
    const env = loadNewsroomEnv({
      CATALOG_ADMIN_TOKEN: TOKEN,
      CATALOG_URL: 'https://catalog.example.test/',
      NEWSROOM_DRY_RUN: 'true',
    });
    expect(env.catalogUrl).toBe('https://catalog.example.test');
    expect(env.dryRun).toBe(true);
  });
});
