/**
 * The newsroom's only door to the open web: one User-Agent, a per-host pause
 * between requests, and a `robots.txt` check for article pages. Feeds and the
 * Steam API are published to be polled, so only page fetches consult robots.
 */
export interface WebResponse {
  status: number;
  headers: Headers;
  text: string;
}

export interface Web {
  get(url: string, headers?: Record<string, string>): Promise<WebResponse>;
  /** Whether `robots.txt` lets this agent fetch `url`. */
  allowed(url: string): Promise<boolean>;
}

export interface WebOptions {
  userAgent: string;
  fetchImpl?: typeof fetch;
  /** Minimum gap between two requests to one host. */
  hostIntervalMs?: number;
  /** Per-host overrides of `hostIntervalMs`, keyed by host. */
  hostIntervals?: Record<string, number>;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export function createWeb(options: WebOptions): Web {
  const fetchImpl = options.fetchImpl ?? fetch;
  const hostIntervalMs = options.hostIntervalMs ?? 1000;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const nextSlot = new Map<string, number>();
  const robots = new Map<string, Promise<RobotsRules | 'deny'>>();
  const token = options.userAgent.split('/')[0]!.toLowerCase();

  async function get(url: string, headers: Record<string, string> = {}): Promise<WebResponse> {
    const host = new URL(url).host;
    const slot = Math.max(now(), nextSlot.get(host) ?? 0);
    nextSlot.set(host, slot + (options.hostIntervals?.[host] ?? hostIntervalMs));
    if (slot > now()) await sleep(slot - now());

    const response = await fetchImpl(url, {
      headers: { 'user-agent': options.userAgent, ...headers },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: response.status, headers: response.headers, text: await response.text() };
  }

  function rulesFor(origin: string): Promise<RobotsRules | 'deny'> {
    let pending = robots.get(origin);
    if (!pending) {
      pending = get(`${origin}/robots.txt`).then(
        (response) => {
          if (response.status >= 500) return 'deny';
          if (response.status >= 400) return { allow: [], disallow: [] };
          return parseRobots(response.text, token);
        },
        () => 'deny' as const,
      );
      robots.set(origin, pending);
    }
    return pending;
  }

  return {
    get,
    async allowed(url) {
      const target = new URL(url);
      const rules = await rulesFor(target.origin);
      if (rules === 'deny') return false;
      return isAllowed(rules, `${target.pathname}${target.search}`);
    },
  };
}

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

/**
 * The group for `token` if the file names it, else the `*` group. Consecutive
 * `User-agent` lines share one group, as RFC 9309 specifies.
 */
export function parseRobots(text: string, token: string): RobotsRules {
  const groups: { agents: string[]; rules: RobotsRules }[] = [];
  let current: { agents: string[]; rules: RobotsRules } | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const field = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === 'allow' && value) current.rules.allow.push(value);
    if (field === 'disallow' && value) current.rules.disallow.push(value);
  }

  const named = groups.filter((group) =>
    group.agents.some((agent) => agent !== '*' && token.includes(agent)),
  );
  const chosen = named.length > 0 ? named : groups.filter((group) => group.agents.includes('*'));
  return {
    allow: chosen.flatMap((group) => group.rules.allow),
    disallow: chosen.flatMap((group) => group.rules.disallow),
  };
}

/** Longest matching rule wins; on a tie, allow wins. */
export function isAllowed(rules: RobotsRules, path: string): boolean {
  const longest = (patterns: string[]) =>
    Math.max(-1, ...patterns.filter((pattern) => matches(pattern, path)).map((p) => p.length));
  return longest(rules.allow) >= longest(rules.disallow);
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`).test(path);
}
