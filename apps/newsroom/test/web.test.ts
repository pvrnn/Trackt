import { describe, expect, it, vi } from 'vitest';
import { createWeb, isAllowed, parseRobots } from '../src/web.js';

const ROBOTS = `
User-agent: GPTBot
Disallow: /

User-agent: *
User-agent: TracktNewsroom
Disallow: /private/
Allow: /private/press
Disallow: /*.pdf$
`;

describe('robots.txt', () => {
  it('applies the group naming the agent, else the wildcard group', () => {
    const rules = parseRobots(ROBOTS, 'tracktnewsroom');
    expect(isAllowed(rules, '/news/1')).toBe(true);
    expect(isAllowed(rules, '/private/x')).toBe(false);
    expect(isAllowed(rules, '/private/press/1')).toBe(true);
    expect(isAllowed(rules, '/file.pdf')).toBe(false);
    expect(isAllowed(parseRobots(ROBOTS, 'gptbot'), '/news/1')).toBe(false);
  });

  it('denies every page of a host whose robots.txt errors, and allows a missing one', async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url.startsWith('https://down.test')
        ? new Response('', { status: 503 })
        : new Response('', { status: 404 }),
    );
    const web = createWeb({
      userAgent: 'TracktNewsroom/0.1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      hostIntervalMs: 0,
    });
    expect(await web.allowed('https://down.test/a')).toBe(false);
    expect(await web.allowed('https://open.test/a')).toBe(true);
    expect(await web.allowed('https://open.test/b')).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('createWeb', () => {
  it('spaces requests to one host and sends the user agent', async () => {
    let clock = 0;
    const waits: number[] = [];
    const fetchImpl = vi.fn(async () => new Response('ok'));
    const web = createWeb({
      userAgent: 'TracktNewsroom/0.1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      hostIntervalMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    await web.get('https://a.test/1');
    await web.get('https://a.test/2');
    await web.get('https://b.test/1');
    expect(waits).toEqual([1000]);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['user-agent']).toBe('TracktNewsroom/0.1');
  });
});
