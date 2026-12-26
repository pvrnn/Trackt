import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const SENSITIVE_PARAMS = ['api_key', 'token', 'access_token', 'client_secret', 'authorization'];

export function sanitizeUrl(value) {
  const url = new URL(value);
  for (const key of SENSITIVE_PARAMS) url.searchParams.delete(key);
  return url.href;
}

export function cachePath(cacheDir, provider, key) {
  const digest = createHash('sha256').update(`${provider}\0${key}`).digest('hex');
  return resolve(cacheDir, provider, `${digest}.json`);
}

export async function readCache(cacheDir, provider, key) {
  try {
    const entry = JSON.parse(await readFile(cachePath(cacheDir, provider, key), 'utf8'));
    return entry?.key === key ? entry : null;
  } catch {
    return null;
  }
}

export async function writeCache(cacheDir, provider, key, body, sourceUrl) {
  const path = cachePath(cacheDir, provider, key);
  await mkdir(resolve(path, '..'), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  const entry = {
    key,
    sourceUrl: sanitizeUrl(sourceUrl),
    fetchedAt: new Date().toISOString(),
    body,
  };
  await writeFile(temporary, JSON.stringify(entry), { mode: 0o600 });
  await rename(temporary, path);
  return entry;
}

async function reserveSlot(cacheDir, provider, intervalMs) {
  await mkdir(cacheDir, { recursive: true });
  const lock = resolve(cacheDir, `${provider}-rate.lock`);
  const statePath = resolve(cacheDir, `${provider}-rate.json`);
  let acquired = false;
  for (let attempt = 0; attempt < 1000 && !acquired; attempt++) {
    try {
      await mkdir(lock);
      acquired = true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const info = await stat(lock);
        if (Date.now() - info.mtimeMs > 30_000) await rm(lock, { recursive: true, force: true });
      } catch {}
      await sleep(10 + (attempt % 20));
    }
  }
  if (!acquired) throw new Error(`Could not acquire ${provider} rate-limit lock`);
  let slot = Date.now();
  try {
    let state = { nextSlot: 0, requests: 0 };
    try {
      state = { ...state, ...JSON.parse(await readFile(statePath, 'utf8')) };
    } catch {}
    const now = Date.now();
    slot = Math.max(now, state.nextSlot ?? 0);
    state.nextSlot = slot + intervalMs;
    state.requests = (state.requests ?? 0) + 1;
    const temporary = `${statePath}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
    await rename(temporary, statePath);
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
  const wait = slot - Date.now();
  if (wait > 0) await sleep(wait);
}

export async function waitForRateSlot(cacheDir, provider, intervalMs = 0) {
  await reserveSlot(cacheDir, provider, intervalMs);
}

function cooldown(response, attempt) {
  const retryAfter = Number(response.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, 300_000);
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) {
    const epoch = reset > 10_000_000_000 ? reset : reset * 1000;
    return Math.min(Math.max(epoch - Date.now(), 1000), 300_000);
  }
  return Math.min(1000 * 2 ** attempt, 30_000);
}

export async function fetchWithRateLimit({
  provider,
  cacheDir,
  intervalMs = 0,
  url,
  method = 'GET',
  headers = {},
  body,
  timeoutMs = 30_000,
  retries = 3,
}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await reserveSlot(cacheDir, provider, intervalMs);
    try {
      const response = await fetch(url, {
        method,
        headers,
        body:
          body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if ((response.status === 429 || response.status >= 500) && attempt < retries) {
        await sleep(cooldown(response, attempt));
        continue;
      }
      if (!response.ok) {
        const error = new Error(
          `${provider} ${response.status}: ${(await response.text()).slice(0, 300)}`,
        );
        error.status = response.status;
        throw error;
      }
      const text = await response.text();
      let payload;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        throw new Error(`${provider} returned non-JSON data`);
      }
      return {
        body: payload,
        sourceUrl: sanitizeUrl(url),
        headers: Object.fromEntries(response.headers.entries()),
        cached: false,
      };
    } catch (error) {
      lastError = error;
      if (error.status && attempt < retries && error.status >= 500) continue;
      if (!error.status && attempt < retries) {
        await sleep(Math.min(1000 * 2 ** attempt, 10_000));
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new Error(`${provider} request failed`);
}

export async function requestJson(options) {
  const { provider, cacheDir, key, refresh = false } = options;
  if (!refresh) {
    const cached = await readCache(cacheDir, provider, key);
    if (cached)
      return { body: cached.body, sourceUrl: cached.sourceUrl, cached: true, headers: {} };
  }
  const result = await fetchWithRateLimit(options);
  await writeCache(cacheDir, provider, key, result.body, result.sourceUrl);
  return result;
}

export async function readEnvCredentials(path, names) {
  const values = {};
  try {
    for (const line of (await readFile(path, 'utf8')).split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*['"]?([^'"#]*)['"]?\s*$/);
      if (match && names.includes(match[1])) values[match[1]] = match[2].trim();
    }
  } catch {}
  return values;
}

export async function tmdbCredentials() {
  const values = await readEnvCredentials(resolve(homedir(), '.config/opencode/tmdb.env'), [
    'TMDB_READ_ACCESS_TOKEN',
    'TMDB_API_KEY',
  ]);
  const accessToken =
    process.env.TMDB_READ_ACCESS_TOKEN ?? process.env.TMDB_TOKEN ?? values.TMDB_READ_ACCESS_TOKEN;
  const apiKey = process.env.TMDB_API_KEY ?? process.env.TMDB_KEY ?? values.TMDB_API_KEY;
  if (!accessToken && !apiKey) throw new Error('TMDB credentials are not configured');
  return { accessToken, apiKey };
}

export function tmdbRequest(credentials, path, params = {}) {
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  const headers = { Accept: 'application/json' };
  if (credentials.accessToken) headers.Authorization = `Bearer ${credentials.accessToken}`;
  else url.searchParams.set('api_key', credentials.apiKey);
  return { url: url.href, headers };
}

export async function mapLimit(items, concurrency, worker) {
  const results = new Array(items.length);
  let next = 0;
  const walk = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, walk));
  return results;
}

export { sleep };
