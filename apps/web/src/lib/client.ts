import ky from 'ky';
import { createIsomorphicFn } from '@tanstack/react-start';
import { configureClient } from '@trackt/client';
import { authClient } from './auth-client';

/**
 * Web's half of the `@trackt/client` seam (ADR-0008 §4).
 *
 * Same-origin in both dev (Vite proxies /api → :3001) and prod (monolith
 * proxy), so the prefix is a bare path and there is no base URL to resolve;
 * the mobile client is the one that has to absolutize against a picked
 * instance.
 *
 * The server render has no origin to be relative to, so it calls the API
 * directly: `API_INTERNAL_URL` (the monolith entrypoint sets it to its own
 * loopback), else the dev API. It carries no cookies — anonymous reads only.
 *
 * Called from `getRouter()` rather than at module scope: that is the single
 * entry both the server render and the browser hydration go through, so the
 * runtime is always configured before anything can fetch, without depending on
 * import order.
 */
const apiPrefix = createIsomorphicFn()
  .server(() => `${process.env.API_INTERNAL_URL ?? 'http://localhost:3001'}/api/v1/`)
  .client(() => '/api/v1/');

export function configureWebClient(): void {
  configureClient({
    http: ky.create({ prefix: apiPrefix() }),
    useIsAuthed: () => !!authClient.useSession().data,
    useViewerId: () => authClient.useSession().data?.user.id ?? null,
  });
}
