import type { JellyfinExport } from '@trackt/shared';
import { z } from 'zod';
import { buildJellyfinExport, type JellyfinItemRow } from './history.js';

/**
 * The viewer's browser talking to their own Jellyfin server, so nothing on the
 * Trackt side has to reach a home network. Jellyfin answers CORS for any origin
 * unless its admin narrowed `CorsHosts`; what stands in the way is the browser
 * itself, which refuses `http://` from an `https://` page unless the target is a
 * local address and the viewer allows it (Chromium's Local Network Access).
 */

export type JellyfinConnectReason =
  | 'invalid-url'
  /** The browser refused before Jellyfin answered: mixed content, a declined prompt, CORS. */
  | 'blocked'
  | 'unreachable'
  | 'not-jellyfin'
  | 'quick-connect-off'
  | 'auth'
  | 'http';

export class JellyfinConnectError extends Error {
  constructor(
    readonly reason: JellyfinConnectReason,
    message: string,
  ) {
    super(message);
  }
}

export interface JellyfinServer {
  url: string;
  name: string | null;
  version: string | null;
}

export interface JellyfinSession {
  server: JellyfinServer;
  deviceId: string;
  token: string;
  userId: string;
  userName: string;
}

export interface JellyfinClientOptions {
  fetch?: typeof fetch;
  /** The page's own protocol; the browser's mixed-content rule depends on it. */
  pageProtocol?: string;
}

const CLIENT = 'Trackt';
const VERSION = '1.0';
const PAGE_SIZE = 500;

/**
 * What a viewer types, or copies from the address bar (`http://nas:8096/web/#/home`),
 * → the server's base URL. A bare host is assumed to be plain HTTP on a LAN.
 */
export function normaliseJellyfinUrl(input: string): string {
  const raw = input.trim();
  if (!raw) throw new JellyfinConnectError('invalid-url', 'enter your Jellyfin address');
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    throw new JellyfinConnectError('invalid-url', `${raw} is not an address`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new JellyfinConnectError(
      'invalid-url',
      'the address must start with http:// or https://',
    );
  }
  const path = url.pathname.replace(/\/web(?:\/.*)?$/i, '').replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '[::1]' || hostname.startsWith('127.');
}

/** `MediaBrowser Client="…", Device="…", DeviceId="…", Version="…", Token="…"`. */
function authorization(deviceId: string, token?: string): string {
  const parts = [
    `Client="${CLIENT}"`,
    `Device="Trackt import"`,
    `DeviceId="${deviceId}"`,
    `Version="${VERSION}"`,
  ];
  if (token) parts.push(`Token="${token}"`);
  return `MediaBrowser ${parts.join(', ')}`;
}

export function createJellyfinClient(options: JellyfinClientOptions = {}) {
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const pageProtocol = options.pageProtocol ?? globalThis.location?.protocol ?? 'https:';

  async function call(
    base: string,
    path: string,
    init: { method?: string; deviceId: string; token?: string; body?: unknown },
  ): Promise<Response> {
    const url = new URL(`${base}${path}`);
    const request: RequestInit & { targetAddressSpace?: string } = {
      method: init.method ?? 'GET',
      headers: {
        Authorization: authorization(init.deviceId, init.token),
        // Some responses come back camelCase unless the profile is named.
        Accept: 'application/json; profile="PascalCase"',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    };
    // Tells Chromium the http:// target is on the local network, which exempts it
    // from mixed-content blocking once the viewer allows the prompt. It must not
    // be set for a public host: Chromium aborts when the address turns out public.
    if (url.protocol === 'http:' && pageProtocol === 'https:' && !isLoopback(url.hostname)) {
      request.targetAddressSpace = 'local';
    }
    try {
      return await doFetch(url.toString(), request);
    } catch (error) {
      const mixed = url.protocol === 'http:' && pageProtocol === 'https:';
      throw new JellyfinConnectError(
        mixed ? 'blocked' : 'unreachable',
        `${base} did not answer (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }

  async function json<T>(response: Response, schema: z.ZodType<T>, what: string): Promise<T> {
    if (response.status === 401 || response.status === 403) {
      throw new JellyfinConnectError('auth', `Jellyfin refused the ${what} (${response.status})`);
    }
    if (!response.ok) {
      throw new JellyfinConnectError('http', `Jellyfin answered ${response.status} to the ${what}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new JellyfinConnectError('not-jellyfin', `the ${what} did not answer with JSON`);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new JellyfinConnectError('not-jellyfin', `the ${what} is not what Jellyfin answers`);
    }
    return parsed.data;
  }

  return {
    /** `GET /System/Info/Public`: no sign-in needed, and it proves the address is Jellyfin. */
    async probe(input: string, deviceId: string): Promise<JellyfinServer> {
      const url = normaliseJellyfinUrl(input);
      const info = await json(
        await call(url, '/System/Info/Public', { deviceId }),
        PublicInfoSchema,
        'server check',
      );
      if (info.ProductName && !/jellyfin/i.test(info.ProductName)) {
        throw new JellyfinConnectError(
          'not-jellyfin',
          `${url} is ${info.ProductName}, not Jellyfin`,
        );
      }
      return { url, name: info.ServerName ?? null, version: info.Version ?? null };
    },

    async startQuickConnect(
      server: JellyfinServer,
      deviceId: string,
    ): Promise<{ code: string; secret: string }> {
      const response = await call(server.url, '/QuickConnect/Initiate', {
        method: 'POST',
        deviceId,
      });
      // 401 here means Quick Connect is switched off, not that anyone is signed out.
      if (response.status === 401 || response.status === 403) {
        throw new JellyfinConnectError(
          'quick-connect-off',
          'Quick Connect is turned off on this server',
        );
      }
      const result = await json(response, QuickConnectSchema, 'Quick Connect request');
      return { code: result.Code, secret: result.Secret };
    },

    /** True once the viewer has entered the code in a signed-in Jellyfin app. */
    async quickConnectApproved(
      server: JellyfinServer,
      deviceId: string,
      secret: string,
    ): Promise<boolean> {
      const response = await call(
        server.url,
        `/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`,
        { deviceId },
      );
      if (response.status === 404) {
        throw new JellyfinConnectError('auth', 'the Quick Connect code expired — start again');
      }
      return (await json(response, QuickConnectSchema, 'Quick Connect check')).Authenticated;
    },

    async finishQuickConnect(
      server: JellyfinServer,
      deviceId: string,
      secret: string,
    ): Promise<JellyfinSession> {
      const result = await json(
        await call(server.url, '/Users/AuthenticateWithQuickConnect', {
          method: 'POST',
          deviceId,
          body: { Secret: secret },
        }),
        AuthenticationSchema,
        'sign-in',
      );
      return session(server, deviceId, result);
    },

    async signIn(
      server: JellyfinServer,
      deviceId: string,
      username: string,
      password: string,
    ): Promise<JellyfinSession> {
      const result = await json(
        await call(server.url, '/Users/AuthenticateByName', {
          method: 'POST',
          deviceId,
          body: { Username: username, Pw: password },
        }),
        AuthenticationSchema,
        'sign-in',
      );
      return session(server, deviceId, result);
    },

    /** The session Trackt opened shows in the viewer's Jellyfin devices until it is closed. */
    async signOut(auth: JellyfinSession): Promise<void> {
      try {
        await call(auth.server.url, '/Sessions/Logout', {
          method: 'POST',
          deviceId: auth.deviceId,
          token: auth.token,
        });
      } catch {
        // Best effort: the history is already read.
      }
    },

    async readHistory(
      auth: JellyfinSession,
      onProgress?: (fraction: number) => void,
    ): Promise<JellyfinExport> {
      const queries: Record<string, string>[] = [
        { includeItemTypes: 'Movie,Episode', isPlayed: 'true' },
        { includeItemTypes: 'Movie,Episode', filters: 'IsResumable' },
        { includeItemTypes: 'Movie', isFavorite: 'true' },
        { includeItemTypes: 'Series' },
      ];
      const rows = new Map<string, JellyfinItemRow>();
      for (const [index, query] of queries.entries()) {
        for (let start = 0; ; start += PAGE_SIZE) {
          const params = new URLSearchParams({
            userId: auth.userId,
            recursive: 'true',
            fields: 'ProviderIds',
            enableUserData: 'true',
            enableImages: 'false',
            startIndex: String(start),
            limit: String(PAGE_SIZE),
            ...query,
          });
          const page = await json(
            await call(auth.server.url, `/Items?${params}`, {
              deviceId: auth.deviceId,
              token: auth.token,
            }),
            ItemsSchema,
            'library read',
          );
          for (const item of page.Items) {
            const row = toRow(item);
            if (row) rows.set(row.id, row);
          }
          const total = page.TotalRecordCount ?? 0;
          onProgress?.(
            Math.min(
              1,
              (index + (total > 0 ? Math.min(1, (start + PAGE_SIZE) / total) : 1)) / queries.length,
            ),
          );
          if (page.Items.length < PAGE_SIZE || start + PAGE_SIZE >= total) break;
        }
      }
      return buildJellyfinExport({
        user: auth.userName,
        server: auth.server.name,
        via: 'server',
        rows: rows.values(),
      });
    },
  };
}

export type JellyfinClient = ReturnType<typeof createJellyfinClient>;

function session(
  server: JellyfinServer,
  deviceId: string,
  result: z.infer<typeof AuthenticationSchema>,
): JellyfinSession {
  return {
    server,
    deviceId,
    token: result.AccessToken,
    userId: result.User.Id,
    userName: result.User.Name ?? 'Jellyfin user',
  };
}

const PublicInfoSchema = z.object({
  ServerName: z.string().nullish(),
  Version: z.string().nullish(),
  ProductName: z.string().nullish(),
  Id: z.string(),
});

const QuickConnectSchema = z.object({
  Authenticated: z.boolean(),
  Secret: z.string(),
  Code: z.string(),
});

const AuthenticationSchema = z.object({
  AccessToken: z.string().min(1),
  User: z.object({ Id: z.string().min(1), Name: z.string().nullish() }),
});

const ItemSchema = z.object({
  Id: z.string(),
  Type: z.string().nullish(),
  Name: z.string().nullish(),
  ProductionYear: z.number().int().nullish(),
  ProviderIds: z.record(z.string(), z.string().nullable()).nullish(),
  SeriesId: z.string().nullish(),
  ParentIndexNumber: z.number().int().nullish(),
  IndexNumber: z.number().int().nullish(),
  UserData: z
    .object({
      Played: z.boolean().nullish(),
      PlayCount: z.number().int().nullish(),
      LastPlayedDate: z.string().nullish(),
      PlaybackPositionTicks: z.number().nullish(),
      IsFavorite: z.boolean().nullish(),
    })
    .nullish(),
});

const ItemsSchema = z.object({
  Items: z.array(ItemSchema),
  TotalRecordCount: z.number().int().nullish(),
});

function toRow(item: z.infer<typeof ItemSchema>): JellyfinItemRow | null {
  const type =
    item.Type === 'Movie'
      ? 'movie'
      : item.Type === 'Episode'
        ? 'episode'
        : item.Type === 'Series'
          ? 'series'
          : null;
  if (!type) return null;
  const providerIds: Record<string, string> = {};
  for (const [key, value] of Object.entries(item.ProviderIds ?? {})) {
    if (value) providerIds[key] = value;
  }
  const data = item.UserData;
  return {
    id: item.Id,
    type,
    title: item.Name?.trim() || null,
    year: item.ProductionYear ?? null,
    providerIds,
    seriesId: item.SeriesId ?? null,
    season: item.ParentIndexNumber ?? null,
    episode: item.IndexNumber ?? null,
    plays: data
      ? {
          played: data.Played ?? false,
          playCount: data.PlayCount ?? 0,
          lastPlayedAt: data.LastPlayedDate ?? null,
          positionTicks: data.PlaybackPositionTicks ?? 0,
          favourite: data.IsFavorite ?? false,
        }
      : null,
  };
}
