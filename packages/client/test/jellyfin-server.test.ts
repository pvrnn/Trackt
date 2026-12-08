import { describe, expect, it } from 'vitest';
import {
  createJellyfinClient,
  JellyfinConnectError,
  normaliseJellyfinUrl,
} from '../src/jellyfin/server.js';

interface Call {
  url: string;
  init: RequestInit & { targetAddressSpace?: string };
}

function fakeJellyfin(
  routes: Record<string, (url: URL, init: RequestInit) => Response | Promise<Response>>,
) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), init: init ?? {} });
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    const route = routes[key];
    return route ? route(url, init ?? {}) : new Response('not found', { status: 404 });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PUBLIC_INFO = {
  ServerName: 'nas',
  Version: '10.11.4',
  ProductName: 'Jellyfin Server',
  Id: 'abc',
};
const DEVICE = 'device-1';

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof JellyfinConnectError ? error.reason : error),
  );

describe('normaliseJellyfinUrl', () => {
  it('reads what people paste out of the address bar', () => {
    expect(normaliseJellyfinUrl('192.168.1.10:8096')).toBe('http://192.168.1.10:8096');
    expect(normaliseJellyfinUrl(' http://nas.local:8096/web/#/home.html ')).toBe(
      'http://nas.local:8096',
    );
    expect(normaliseJellyfinUrl('https://media.example.org/jellyfin/')).toBe(
      'https://media.example.org/jellyfin',
    );
  });

  it('refuses what is not a web address', () => {
    expect(() => normaliseJellyfinUrl('')).toThrow(JellyfinConnectError);
    expect(() => normaliseJellyfinUrl('ftp://nas')).toThrow(/http/);
  });
});

describe('createJellyfinClient', () => {
  it('marks a LAN http:// server as local for Chromium, but never a public or loopback one', async () => {
    const { fetch, calls } = fakeJellyfin({ 'GET /System/Info/Public': () => json(PUBLIC_INFO) });
    const client = createJellyfinClient({ fetch, pageProtocol: 'https:' });

    const server = await client.probe('192.168.1.10:8096', DEVICE);
    expect(server).toEqual({ url: 'http://192.168.1.10:8096', name: 'nas', version: '10.11.4' });
    await client.probe('https://media.example.org', DEVICE);
    await client.probe('http://localhost:8096', DEVICE);

    expect(calls.map((call) => call.init.targetAddressSpace)).toEqual([
      'local',
      undefined,
      undefined,
    ]);
    expect(new Headers(calls[0]!.init.headers).get('Authorization')).toBe(
      'MediaBrowser Client="Trackt", Device="Trackt import", DeviceId="device-1", Version="1.0"',
    );
    // A 12.4 server answered camelCase until the PascalCase profile was named.
    expect(new Headers(calls[0]!.init.headers).get('Accept')).toBe(
      'application/json; profile="PascalCase"',
    );
  });

  it('tells a browser block from a server that is down, and anything else from Jellyfin', async () => {
    const failing = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof globalThis.fetch;
    expect(
      await reasonOf(
        createJellyfinClient({ fetch: failing, pageProtocol: 'https:' }).probe(
          '192.168.1.10',
          DEVICE,
        ),
      ),
    ).toBe('blocked');
    expect(
      await reasonOf(
        createJellyfinClient({ fetch: failing, pageProtocol: 'https:' }).probe(
          'https://jf.example.org',
          DEVICE,
        ),
      ),
    ).toBe('unreachable');

    const { fetch } = fakeJellyfin({
      'GET /System/Info/Public': () => json({ ProductName: 'Emby Server', Id: 'x' }),
    });
    expect(
      await reasonOf(createJellyfinClient({ fetch }).probe('https://emby.example.org', DEVICE)),
    ).toBe('not-jellyfin');
  });

  it('signs in through Quick Connect and signs out afterwards', async () => {
    let approved = false;
    const { fetch, calls } = fakeJellyfin({
      'POST /QuickConnect/Initiate': () =>
        json({ Authenticated: false, Secret: 's3cret', Code: '123456' }),
      'GET /QuickConnect/Connect': (url) =>
        json({ Authenticated: approved, Secret: url.searchParams.get('secret'), Code: '123456' }),
      'POST /Users/AuthenticateWithQuickConnect': () =>
        json({ AccessToken: 'tok', User: { Id: 'u1', Name: 'paul' } }),
      'POST /Sessions/Logout': () => new Response(null, { status: 204 }),
    });
    const client = createJellyfinClient({ fetch, pageProtocol: 'https:' });
    const server = { url: 'https://jf.example.org', name: 'nas', version: null };

    const { code, secret } = await client.startQuickConnect(server, DEVICE);
    expect(code).toBe('123456');
    expect(await client.quickConnectApproved(server, DEVICE, secret)).toBe(false);
    approved = true;
    expect(await client.quickConnectApproved(server, DEVICE, secret)).toBe(true);

    const session = await client.finishQuickConnect(server, DEVICE, secret);
    expect(session).toMatchObject({ token: 'tok', userId: 'u1', userName: 'paul' });
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ Secret: 's3cret' });

    await client.signOut(session);
    expect(new Headers(calls.at(-1)!.init.headers).get('Authorization')).toContain('Token="tok"');
  });

  it('says so when Quick Connect is switched off', async () => {
    const { fetch } = fakeJellyfin({
      'POST /QuickConnect/Initiate': () => new Response('', { status: 401 }),
    });
    const server = { url: 'https://jf.example.org', name: null, version: null };
    expect(await reasonOf(createJellyfinClient({ fetch }).startQuickConnect(server, DEVICE))).toBe(
      'quick-connect-off',
    );
  });

  it('pages through the library and keeps what the viewer touched', async () => {
    const played = Array.from({ length: 501 }, (_, index) => ({
      Id: `e${index}`,
      Type: 'Episode',
      Name: `Episode ${index + 1}`,
      SeriesId: 's1',
      ParentIndexNumber: 1,
      IndexNumber: index + 1,
      UserData: {
        Played: true,
        PlayCount: 1,
        LastPlayedDate: '2025-02-01T20:00:00.0000000Z',
        PlaybackPositionTicks: 0,
        IsFavorite: false,
      },
    }));
    played.push({
      Id: 'm1',
      Type: 'Movie',
      Name: 'Arrival',
      ProductionYear: 2016,
      ProviderIds: { Tmdb: '329865', Imdb: 'tt2543164', Tvdb: null },
      UserData: {
        Played: true,
        PlayCount: 1,
        LastPlayedDate: '2025-03-04T21:00:00Z',
        PlaybackPositionTicks: 0,
        IsFavorite: false,
      },
    } as unknown as (typeof played)[number]);

    const { fetch, calls } = fakeJellyfin({
      'GET /Items': (url) => {
        const start = Number(url.searchParams.get('startIndex'));
        const limit = Number(url.searchParams.get('limit'));
        if (url.searchParams.get('isPlayed') === 'true') {
          return json({
            Items: played.slice(start, start + limit),
            TotalRecordCount: played.length,
          });
        }
        if (url.searchParams.get('includeItemTypes') === 'Series') {
          return json({
            Items: [
              {
                Id: 's1',
                Type: 'Series',
                Name: 'Severance',
                ProductionYear: 2022,
                ProviderIds: { Tvdb: '371980' },
                UserData: { Played: false, PlayCount: 0, IsFavorite: true },
              },
            ],
            TotalRecordCount: 1,
          });
        }
        return json({ Items: [], TotalRecordCount: 0 });
      },
    });
    const client = createJellyfinClient({ fetch, pageProtocol: 'https:' });
    const progress: number[] = [];
    const history = await client.readHistory(
      {
        server: { url: 'https://jf.example.org', name: 'nas', version: null },
        deviceId: DEVICE,
        token: 'tok',
        userId: 'u1',
        userName: 'paul',
      },
      (fraction) => progress.push(fraction),
    );

    expect(calls.filter((call) => call.url.includes('isPlayed=true'))).toHaveLength(2);
    expect(progress.at(-1)).toBe(1);
    expect(history).toMatchObject({ user: 'paul', server: 'nas', via: 'server' });
    expect(history.episodes).toHaveLength(501);
    expect(history.movies).toEqual([
      expect.objectContaining({
        id: 'm1',
        providerIds: { Tmdb: '329865', Imdb: 'tt2543164' },
        lastPlayedAt: '2025-03-04',
      }),
    ]);
    expect(history.series).toEqual([
      {
        id: 's1',
        title: 'Severance',
        year: 2022,
        providerIds: { Tvdb: '371980' },
        favourite: true,
      },
    ]);
  });
});
