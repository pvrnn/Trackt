import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  createDb,
  media,
  progress,
  runMigrations,
  seedMedia,
  userMedia,
  users,
  type Db,
} from '@trackt/db';
import { canonicalMediaId, loadEnv, type MediaDetail, type ProfileSummary } from '@trackt/shared';
import { createAuth } from '../src/auth.js';
import { buildApp, type App } from '../src/app.js';

/**
 * Postgres-backed profile + favourites tests (own `trackt_profile_test` db,
 * self-skips without Docker, fresh user per run — same pattern as the other
 * integration suites).
 */

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL_PROFILE ??
  'postgres://trackt:trackt@localhost:5432/trackt_profile_test';

async function ensureTestDatabase(): Promise<boolean> {
  const adminUrl = new URL(TEST_DATABASE_URL);
  const testDbName = adminUrl.pathname.slice(1);
  adminUrl.pathname = '/trackt';
  const admin = postgres(adminUrl.href, { max: 1, connect_timeout: 3 });
  try {
    const exists = await admin`SELECT 1 FROM pg_database WHERE datname = ${testDbName}`;
    if (exists.length === 0) await admin.unsafe(`CREATE DATABASE "${testDbName}"`);
    return true;
  } catch (error) {
    if (process.env.CI_REQUIRE_DB) {
      throw new Error(`Postgres is unavailable but CI_REQUIRE_DB is set: ${String(error)}`, {
        cause: error,
      });
    }
    return false;
  } finally {
    await admin.end();
  }
}

const available = await ensureTestDatabase();

const bebopId = canonicalMediaId('anime', 1);
const frierenId = canonicalMediaId('anime', 154587);
const berserkId = canonicalMediaId('manga', 30002);

describe.runIf(available)('profile + favourites (postgres)', () => {
  let app: App;
  let db: Db;
  let cookie: string;

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDb(TEST_DATABASE_URL, { max: 1 });
    await seedMedia(db);
    const env = loadEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      AUTH_EMAIL_VERIFICATION: 'off',
      CATALOG_URL: '',
    });
    app = await buildApp({ env, db, auth: createAuth(db, env) });

    const stamp = Date.now();
    const signUp = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        name: 'Profile Tester',
        username: `prof${stamp}`.slice(0, 20),
        email: `profile-${stamp}@example.com`,
        password: 'a-strong-password-1',
      },
    });
    expect(signUp.statusCode).toBe(200);
    cookie = (signUp.headers['set-cookie'] as string[] | string | undefined)
      ?.toString()
      .split(';')[0] as string;
  });

  afterAll(async () => {
    await app?.close();
  });

  async function getProfile(): Promise<ProfileSummary> {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/me/profile',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    return response.json();
  }

  it('requires a session for the profile and favourite mutations', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/me/profile' })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'PUT', url: `/api/v1/media/${bebopId}/favorite` })).statusCode,
    ).toBe(401);
  });

  it('serves identity and zeroed stats for a fresh account', async () => {
    const profile = await getProfile();
    expect(profile.user.name).toBe('Profile Tester');
    expect(profile.user.username).toMatch(/^prof/);
    expect(profile.stats).toMatchObject({
      completed: 0,
      titlesTracked: 0,
      meanRating: null,
      friendCount: 0,
      incomingRequestCount: 0,
    });
    expect(profile.favorites).toEqual([]);
  });

  it('keeps preferred kinds private and seeds recommendations before tracking', async () => {
    const url = '/api/v1/me/preferred-kinds';
    const headers = { cookie };
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url, headers })).json()).toBeNull();
    const update = (preferredKinds: string[]) =>
      app.inject({
        method: 'PATCH',
        url: '/api/v1/me/profile',
        headers,
        payload: { preferredKinds },
      });
    for (const invalid of [[], ['movie', 'movie'], ['book']])
      expect((await update(invalid)).statusCode).toBe(400);
    for (const kinds of [['anime', 'movie'], ['manga']]) {
      expect((await update(kinds)).statusCode).toBe(200);
      expect((await app.inject({ url, headers })).json()).toEqual(kinds);
      const profile = await getProfile();
      expect(profile.user.preferredKinds).toEqual(kinds);
      const visitor = await app.inject({
        url: '/api/v1/users/' + profile.user.username + '/profile',
      });
      expect(visitor.statusCode).toBe(200);
      expect(visitor.json().user).not.toHaveProperty('preferredKinds');
      const picks = await app.inject({ url: '/api/v1/me/picks', headers });
      expect(picks.statusCode).toBe(200);
      expect(picks.json().shelves.map((s: { kind: string }) => s.kind)).toEqual(kinds);
      expect(
        picks.json().preview.every((item: { kind: string }) => kinds.includes(item.kind)),
      ).toBe(true);
    }
  });

  it('ranks favourites per kind in insertion order, idempotently', async () => {
    for (const id of [bebopId, berserkId, frierenId, bebopId]) {
      const response = await app.inject({
        method: 'PUT',
        url: `/api/v1/media/${id}/favorite`,
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
    }
    const profile = await getProfile();
    expect(
      profile.favorites.map((entry) => ({ id: entry.id, kind: entry.kind, rank: entry.rank })),
    ).toEqual([
      { id: bebopId, kind: 'anime', rank: 1 },
      { id: frierenId, kind: 'anime', rank: 2 },
      { id: berserkId, kind: 'manga', rank: 1 },
    ]);
  });

  it('exposes favourited state on the media detail and removes cleanly', async () => {
    const detail = async (): Promise<MediaDetail> => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/media/${bebopId}`,
        headers: { cookie },
      });
      return response.json();
    };
    expect((await detail()).viewer?.favorited).toBe(true);

    const remove = await app.inject({
      method: 'DELETE',
      url: `/api/v1/media/${bebopId}/favorite`,
      headers: { cookie },
    });
    expect(remove.statusCode).toBe(200);
    expect((await detail()).viewer?.favorited).toBe(false);
    // Frieren moves up to rank 1 in the anime shelf? No — ranks are recomputed
    // from position order on read, so it becomes the sole anime favourite.
    const profile = await getProfile();
    expect(profile.favorites.filter((entry) => entry.kind === 'anime')).toEqual([
      expect.objectContaining({ id: frierenId, rank: 1 }),
    ]);
  });

  it('hides soft-deleted media from the favourites shelves (the row stays)', async () => {
    const before = await getProfile();
    expect(before.favorites.map((entry) => entry.id)).toContain(frierenId);
    try {
      await db.update(media).set({ deletedAt: new Date() }).where(eq(media.id, frierenId));
      const profile = await getProfile();
      expect(profile.favorites.map((entry) => entry.id)).not.toContain(frierenId);
    } finally {
      await db.update(media).set({ deletedAt: null }).where(eq(media.id, frierenId));
    }
    // Back in circulation, the favourite row was never touched.
    const restored = await getProfile();
    expect(restored.favorites.map((entry) => entry.id)).toContain(frierenId);
  });

  it('shares only the saved layout and rejects invalid tiles without overwriting it', async () => {
    const { user } = await getProfile();
    const position = { x: 1, y: 3, rows: 2 };
    const layout = {
      tiles: [{ kind: 'trophies', width: 'wide', position }],
    };
    const save = (tiles: unknown) =>
      app.inject({
        method: 'PATCH',
        url: '/api/v1/me/profile',
        headers: { cookie },
        payload: { layout: { ...layout, tiles } },
      });
    expect((await save(layout.tiles)).statusCode).toBe(200);
    for (const invalid of [
      [...layout.tiles, ...layout.tiles],
      [...layout.tiles, { kind: 'taste', width: 'small', position }],
      [{ kind: 'completed', width: 'wide', position }],
      [{ kind: 'trophies', width: 'large', position }],
      [{ kind: 'trophies', width: 'half', position: { ...position, rows: 3 } }],
      [{ kind: 'timeline', width: 'full', position }],
      [{ kind: 'now', width: 'wide', position: { ...position, y: -1 } }],
      [{ kind: 'imports', width: 'full' }],
      [{ kind: 'image', src: 'https://example.com/image.jpg', alt: '', format: 'square' }],
    ]) {
      expect((await save(invalid)).statusCode).toBe(400);
    }
    expect((await getProfile()).layout).toEqual(layout);
    const visitor = await app.inject({
      method: 'GET',
      url: '/api/v1/users/' + user.username + '/profile',
    });
    expect(visitor.statusCode).toBe(200);
    expect(visitor.json().layout).toEqual(layout);
    expect(visitor.json().stats).not.toHaveProperty('incomingRequestCount');
  });

  it('updates display name and bio via PATCH, rejects empty updates', async () => {
    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me/profile',
      headers: { cookie },
      payload: { name: 'Renamed Tester', bio: 'Tracks everything.' },
    });
    expect(patch.statusCode).toBe(200);
    const profile = await getProfile();
    expect(profile.user).toMatchObject({ name: 'Renamed Tester', bio: 'Tracks everything.' });

    const clearBio = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me/profile',
      headers: { cookie },
      payload: { bio: null },
    });
    expect(clearBio.statusCode).toBe(200);
    expect((await getProfile()).user.bio).toBeNull();

    const empty = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me/profile',
      headers: { cookie },
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
    const blankName = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me/profile',
      headers: { cookie },
      payload: { name: '   ' },
    });
    expect(blankName.statusCode).toBe(400);
  });

  it('ignores legacy Discord handles and rejects manual Discord updates', async () => {
    const { username } = (await getProfile()).user;
    await db
      .update(users)
      .set({
        socialLinks: { discord: 'fake#1234', steam: 'https://steamcommunity.com/id/test' },
        hiddenSocialLinks: { discord: 'hidden#1234' },
      })
      .where(eq(users.username, username));
    const owner = (await getProfile()).user;
    expect(owner.socialLinks).toEqual({ steam: 'https://steamcommunity.com/id/test' });
    expect(owner.hiddenSocialLinks).toEqual({});
    const visitor = await app.inject('/api/v1/users/' + username + '/profile');
    expect(visitor.statusCode).toBe(200);
    expect(visitor.json().user.socialLinks).toEqual(owner.socialLinks);
    for (const field of ['socialLinks', 'hiddenSocialLinks']) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me/profile',
        headers: { cookie },
        payload: { [field]: { discord: 'fake#1234' } },
      });
      expect(response.statusCode).toBe(400);
    }
  });

  it('stores, replaces, and validates social links', async () => {
    const set = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me/profile',
      headers: { cookie },
      payload: {
        hiddenSocialLinks: { website: 'https://private.example.com' },
        socialLinks: {
          x: 'https://x.com/tracktester',
          steam: 'https://steamcommunity.com/id/tracktester',
          reddit: 'https://www.reddit.com/user/tracktester',
          anilist: 'https://anilist.co/user/tracktester',
        },
      },
    });
    expect(set.statusCode).toBe(200);
    expect((await getProfile()).user.socialLinks).toEqual({
      x: 'https://x.com/tracktester',
      steam: 'https://steamcommunity.com/id/tracktester',
      reddit: 'https://www.reddit.com/user/tracktester',
      anilist: 'https://anilist.co/user/tracktester',
    });

    const owner = (await getProfile()).user;
    expect(owner.hiddenSocialLinks).toEqual({ website: 'https://private.example.com' });
    const visitor = await app.inject('/api/v1/users/' + owner.username + '/profile');
    expect(visitor.statusCode).toBe(200);
    expect(visitor.body).not.toContain('private.example.com');

    // Full replacement: omitting a platform unlinks it.
    await app.inject({
      method: 'PATCH',
      url: '/api/v1/me/profile',
      headers: { cookie },
      payload: { socialLinks: { website: 'https://paulv.dev' } },
    });
    expect((await getProfile()).user.socialLinks).toEqual({ website: 'https://paulv.dev' });

    for (const socialLinks of [
      { x: 'http://x.com/insecure' }, // https only
      { x: 'not a url' },
      { discord: 'https://discord.com/' },
      { myspace: 'https://myspace.com/tom' }, // unknown platform
    ]) {
      const bad = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me/profile',
        headers: { cookie },
        payload: { socialLinks },
      });
      expect(bad.statusCode, JSON.stringify(socialLinks)).toBe(400);
    }
  });

  it('uploads, serves, and removes an avatar', async () => {
    // 1×1 transparent PNG.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const boundary = '----trackt-test-boundary';
    const multipart = (filename: string, mime: string, body: Buffer) =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="${filename}"\r\ncontent-type: ${mime}\r\n\r\n`,
        ),
        body,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

    const upload = await app.inject({
      method: 'POST',
      url: '/api/v1/me/avatar',
      headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipart('avatar.png', 'image/png', png),
    });
    expect(upload.statusCode).toBe(200);
    const { image } = upload.json();
    expect(image).toMatch(/^\/uploads\/avatars\/.+\.png$/);
    expect((await getProfile()).user.image).toBe(image);

    const served = await app.inject({ method: 'GET', url: image });
    expect(served.statusCode).toBe(200);
    expect(served.rawPayload.equals(png)).toBe(true);

    const badType = await app.inject({
      method: 'POST',
      url: '/api/v1/me/avatar',
      headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipart('avatar.gif', 'image/gif', png),
    });
    expect(badType.statusCode).toBe(400);

    const remove = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me/avatar',
      headers: { cookie },
    });
    expect(remove.statusCode).toBe(200);
    expect((await getProfile()).user.image).toBeNull();
    // The stored file is gone too.
    expect((await app.inject({ method: 'GET', url: image })).statusCode).toBe(404);
  });

  it('aggregates tracking stats and mean rating', async () => {
    await app.inject({
      method: 'PUT',
      url: `/api/v1/media/${bebopId}/log`,
      headers: { cookie },
      payload: { status: 'completed' },
    });
    for (const [id, score] of [
      [bebopId, 8],
      [berserkId, 9],
    ] as const) {
      await app.inject({
        method: 'PUT',
        url: `/api/v1/media/${id}/rating`,
        headers: { cookie },
        payload: { score },
      });
    }
    const profile = await getProfile();
    expect(profile.stats).toMatchObject({ completed: 1, titlesTracked: 1, meanRating: 8.5 });
    expect(profile.activity.length).toBeGreaterThan(0);
  });

  it('carries the in-progress row and the taste aggregates', async () => {
    for (const [method, url, payload] of [
      ['PUT', `/api/v1/media/${frierenId}/progress/1`, undefined],
      ['PUT', `/api/v1/media/${bebopId}/rating`, { score: 10 }],
    ] as const) {
      const response = await app.inject({ method, url, headers: { cookie }, payload });
      expect(response.statusCode, url).toBe(200);
    }
    const profile = await getProfile();
    expect(profile.inProgress).toEqual([
      expect.objectContaining({ id: frierenId, kind: 'anime', watched: 1 }),
    ]);
    expect(profile.inProgressCount).toBe(1);
    expect(profile.taste.kinds).toEqual([{ kind: 'anime', count: 2 }]);
    expect(profile.taste.genres).toContainEqual({ name: 'action', count: 1 });
    expect(profile.taste).toMatchObject({ ratedCount: 2, perfectTens: 1 });
  });

  describe('account deletion (DELETE /me)', () => {
    /**
     * On its own account, not the suite's: the point of the endpoint is that
     * everything goes, and running it against the shared user would take the
     * rest of the file with it.
     */
    async function throwawayAccount(): Promise<{ id: string; cookie: string }> {
      const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const signUp = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: {
          name: 'Doomed Account',
          username: `doom${stamp}`.slice(0, 20),
          email: `doomed-${stamp}@example.com`,
          password: 'a-strong-password-1',
        },
      });
      expect(signUp.statusCode).toBe(200);
      return {
        id: signUp.json().user.id as string,
        cookie: (signUp.headers['set-cookie'] as string[] | string | undefined)
          ?.toString()
          .split(';')[0] as string,
      };
    }

    it('requires a session', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/v1/me',
        payload: { password: 'a-strong-password-1' },
      });
      expect(response.statusCode).toBe(401);
    });

    it('rejects a wrong password and leaves the account standing', async () => {
      const account = await throwawayAccount();
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/v1/me',
        headers: { cookie: account.cookie },
        payload: { password: 'not-the-password' },
      });
      expect(response.statusCode).toBe(400);
      const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, account.id));
      expect(row).toBeDefined();
      // Still signed in, too — a failed deletion must not cost the session.
      const profile = await app.inject({
        method: 'GET',
        url: '/api/v1/me/profile',
        headers: { cookie: account.cookie },
      });
      expect(profile.statusCode).toBe(200);
    });

    it('deletes the account, its tracking rows and its session', async () => {
      const account = await throwawayAccount();
      // Something to cascade: a log row and a progress row, which are the two
      // tables a check-in touches.
      const checkIn = await app.inject({
        method: 'PUT',
        url: `/api/v1/media/${bebopId}/progress/1`,
        headers: { cookie: account.cookie },
      });
      expect(checkIn.statusCode).toBe(200);
      expect(
        await db
          .select({ userId: userMedia.userId })
          .from(userMedia)
          .where(eq(userMedia.userId, account.id)),
      ).not.toHaveLength(0);

      const response = await app.inject({
        method: 'DELETE',
        url: '/api/v1/me',
        headers: { cookie: account.cookie },
        payload: { password: 'a-strong-password-1' },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ deleted: true });

      expect(
        await db.select({ id: users.id }).from(users).where(eq(users.id, account.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ userId: userMedia.userId })
          .from(userMedia)
          .where(eq(userMedia.userId, account.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ userId: progress.userId })
          .from(progress)
          .where(eq(progress.userId, account.id)),
      ).toHaveLength(0);

      // The cookie is a key to a session row that went with the user.
      const after = await app.inject({
        method: 'GET',
        url: '/api/v1/me/profile',
        headers: { cookie: account.cookie },
      });
      expect(after.statusCode).toBe(401);

      // And the catalog it was tracking is untouched — `media.created_by` is a
      // deliberate `set null`, not a cascade.
      expect(
        await db.select({ id: media.id }).from(media).where(eq(media.id, bebopId)),
      ).toHaveLength(1);
    });
  });
});

describe.runIf(!available)('profile + favourites (postgres)', () => {
  it.skip('skipped: dev Postgres not reachable — run docker compose -f docker-compose.dev.yml up -d', () => {});
});
