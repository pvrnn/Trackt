import { describe, expect, it } from 'vitest';
import { loadNewsroomEnv, newsroomEnabled, NewsroomEnvValidationError } from '../src/env.js';

const TOKEN = 'a-token-of-sixteen-chars';

describe('loadNewsroomEnv', () => {
  it('refuses to start without a catalog admin token', () => {
    expect(() => loadNewsroomEnv({})).toThrow(NewsroomEnvValidationError);
  });

  it('defaults to a real run of the most important stories, watching this year’s games', () => {
    const env = loadNewsroomEnv({ CATALOG_ADMIN_TOKEN: TOKEN }, new Date('2026-12-08T00:00:00Z'));
    expect(env).toMatchObject({
      catalogUrl: 'http://localhost:3002',
      traceContent: false,
      dryRun: false,
      autoPublish: true,
      followUpDays: 3,
      updateWorks: true,
      minImportance: 4,
      steamIntervalHours: 6,
      steamMinRatingCount: 500,
      steamFromYear: 2026,
      intervalMinutes: undefined,
    });
  });

  it('keeps the OpenCode key and DeepSeek settings separate from legacy provider settings', () => {
    const source = {
      CATALOG_ADMIN_TOKEN: TOKEN,
      LLM_API_KEY: 'legacy',
      LLM_BASE_URL: 'https://other.example/v1',
      LLM_MODEL: 'other',
      LLM_EXTRA_BODY: '{"reasoning_effort":"low"}',
      LLM_TIMEOUT_MS: '60000',
    };
    expect(loadNewsroomEnv({ ...source, OPENCODE_API_KEY: 'test' }).llm).toEqual({
      apiKey: 'test',
      baseUrl: 'https://opencode.ai/inference/openai/v1',
      model: 'deepseek-v4.1-flash',
      jsonMode: 'json_object',
      extraBody: { thinking: { type: 'disabled' } },
      timeoutMs: 60000,
      maxOutputTokens: 8000,
    });
    expect(loadNewsroomEnv({ ...source, OPENCODE_API_KEY: '' }).llm).toMatchObject({
      apiKey: 'legacy',
      baseUrl: source.LLM_BASE_URL,
      model: 'other',
    });
  });

  it('reads the dry-run flag and strips a trailing slash from the catalog URL', () => {
    const env = loadNewsroomEnv({
      CATALOG_ADMIN_TOKEN: TOKEN,
      CATALOG_URL: 'https://catalog.example.test/',
      NEWSROOM_TRACE_CONTENT: 'true',
      NEWSROOM_DRY_RUN: 'true',
    });
    expect(env.catalogUrl).toBe('https://catalog.example.test');
    expect(env.traceContent).toBe(true);
    expect(env.dryRun).toBe(true);
  });

  it('turns off auto-publish and work updates, and treats an empty flag as its default', () => {
    const env = loadNewsroomEnv({
      CATALOG_ADMIN_TOKEN: TOKEN,
      NEWSROOM_AUTO_PUBLISH: 'false',
      NEWSROOM_UPDATE_WORKS: '0',
      NEWSROOM_DRY_RUN: '',
    });
    expect(env).toMatchObject({ autoPublish: false, updateWorks: false, dryRun: false });
  });
});

describe('newsroomEnabled', () => {
  it('is on unless switched off, whatever else is configured', () => {
    expect(newsroomEnabled({})).toBe(true);
    expect(newsroomEnabled({ NEWSROOM_ENABLED: '' })).toBe(true);
    expect(newsroomEnabled({ NEWSROOM_ENABLED: 'false' })).toBe(false);
    expect(newsroomEnabled({ NEWSROOM_ENABLED: '0' })).toBe(false);
  });
});
