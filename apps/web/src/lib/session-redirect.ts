import { createIsomorphicFn } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';
import { authClient } from './auth-client';

/** Past this the landing renders as if signed out rather than hold the first byte. */
const SSR_SESSION_TIMEOUT_MS = 1_000;

/**
 * Whether the visitor is signed in, for public pages that send a signed-in
 * visitor on rather than render (the landing). Fails open: any error reads as
 * signed out, so a slow or broken auth call shows the landing, never a blank.
 *
 * The server render forwards the request's cookie to the API's own
 * `get-session` over `API_INTERNAL_URL`, and skips the call when no session
 * cookie is present, so a signed-out visitor costs nothing.
 */
export const hasSession = createIsomorphicFn()
  .server(async (): Promise<boolean> => {
    const cookie = getRequestHeader('cookie');
    if (!cookie?.includes('session_token')) return false;
    try {
      const base = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';
      const response = await fetch(`${base}/api/auth/get-session`, {
        headers: { cookie },
        signal: AbortSignal.timeout(SSR_SESSION_TIMEOUT_MS),
      });
      if (!response.ok) return false;
      return !!(await response.json());
    } catch {
      return false;
    }
  })
  .client(async (): Promise<boolean> => {
    try {
      const { data } = await authClient.getSession();
      return !!data;
    } catch {
      return false;
    }
  });
