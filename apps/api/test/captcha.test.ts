import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { loadEnv, type Env } from '@trackt/shared';
import { buildApp, type App } from '../src/app.js';
import { baseAuthOptions, type Auth } from '../src/auth.js';

const base = { NODE_ENV: 'test', LOG_LEVEL: 'error', AUTH_EMAIL_VERIFICATION: 'off' };
const off = loadEnv(base);
const on = loadEnv({ ...base, TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret' });

const build = (env: Env) =>
  buildApp({
    env,
    auth: betterAuth({
      ...baseAuthOptions(env),
      logger: { disabled: true },
      database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    }) as unknown as Auth,
  });

const signUp = (username: string, token?: string, url = '/api/auth/sign-up/email') => ({
  method: 'POST' as const,
  url,
  headers: { origin: on.APP_URL, ...(token ? { 'x-captcha-response': token } : {}) },
  payload: {
    name: username,
    email: `${username}@example.com`,
    password: 'password123',
    username,
  },
});

/** Cloudflare's siteverify, accepting exactly the token `good`. */
function stubSiteverify() {
  const stub = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const { secret, response } = JSON.parse(String(init?.body));
    return Response.json({ success: secret === 'secret' && response === 'good' });
  });
  vi.stubGlobal('fetch', stub);
  return stub;
}

afterEach(() => vi.unstubAllGlobals());

describe('captcha configured', () => {
  let app: App;

  beforeAll(async () => {
    app = await build(on);
  });
  afterAll(() => app.close());

  it('refuses a sign-up without a token', async () => {
    const siteverify = stubSiteverify();
    const response = await app.inject(signUp('robot'));
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('MISSING_RESPONSE');
    expect(siteverify).not.toHaveBeenCalled();
  });

  it('refuses a token Cloudflare rejects, and accepts a good one', async () => {
    stubSiteverify();
    const bad = await app.inject(signUp('human', 'bad'));
    expect(bad.statusCode).toBe(403);
    expect(bad.json().code).toBe('VERIFICATION_FAILED');

    const good = await app.inject(signUp('human', 'good'));
    expect(good.statusCode).toBe(200);
    expect(good.json().user.username).toBe('human');
  });

  it('refuses the sign-up when Cloudflare cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const response = await app.inject(signUp('unlucky', 'good'));
    expect(response.statusCode).toBe(500);
  });

  // The plugin matches the raw path, the router a parsed one.
  it.each([
    '/api/auth/sign-up/email/',
    '/api/auth//sign-up/email',
    '/api/auth/sign-up//email',
    '/api/auth/sign-up/%65mail',
    '/api/auth/sign%2Dup/email',
    '/api/auth/sign-up%2Femail',
    '/api/auth/Sign-Up/Email',
    '/api/auth/x/../sign-up/email',
  ])('is not sidestepped by spelling the path %s', async (url) => {
    stubSiteverify();
    const response = await app.inject(signUp('sneaky', undefined, url));
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('leaves sign-in alone', async () => {
    stubSiteverify();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: on.APP_URL },
      payload: { email: 'human@example.com', password: 'password123' },
    });
    expect(response.statusCode).toBe(200);
  });

  it('publishes the site key and never the secret', async () => {
    const config = await app.inject({ method: 'GET', url: '/api/v1/captcha' });
    expect(config.json()).toEqual({ turnstileSiteKey: 'site-key' });
  });

  it('serves the widget page for the mobile WebView', async () => {
    const page = await app.inject({ method: 'GET', url: '/api/v1/captcha/widget?lang=fr' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.body).toContain("sitekey: 'site-key'");
    expect(page.body).toContain("language: 'fr'");
    expect(page.body).not.toContain('secret');
  });

  it('refuses a language that is not one', async () => {
    const page = await app.inject({
      method: 'GET',
      url: `/api/v1/captcha/widget?lang=${encodeURIComponent("';alert(1)//")}`,
    });
    expect(page.statusCode).toBe(400);
  });
});

describe('captcha not configured', () => {
  let app: App;

  beforeAll(async () => {
    app = await build(off);
  });
  afterAll(() => app.close());

  it('signs up without one', async () => {
    const response = await app.inject(signUp('open'));
    expect(response.statusCode).toBe(200);
  });

  it('says so, and has no widget page', async () => {
    const config = await app.inject({ method: 'GET', url: '/api/v1/captcha' });
    expect(config.json()).toEqual({ turnstileSiteKey: null });
    const page = await app.inject({ method: 'GET', url: '/api/v1/captcha/widget' });
    expect(page.statusCode).toBe(404);
  });
});
