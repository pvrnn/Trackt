import { useQueryClient } from '@tanstack/react-query';
import { createIsomorphicFn } from '@tanstack/react-start';
import { fetchShowcasePage, seedShowcase, type ShowcasePage } from '@trackt/client';

/** Past this the page renders without covers rather than hold the first byte. */
const SSR_SHOWCASE_TIMEOUT_MS = 1_500;

/**
 * Loader for the pages that open on the cover wall (landing, auth): fetched
 * during the server render so the covers are in the first HTML, and the image
 * requests start before any script runs. On a client navigation it returns
 * null and the wall fetches as usual rather than holding the transition.
 */
export const loadShowcaseForRender = createIsomorphicFn()
  .server(async (): Promise<ShowcasePage | null> => {
    try {
      return await fetchShowcasePage(0, { signal: AbortSignal.timeout(SSR_SHOWCASE_TIMEOUT_MS) });
    } catch {
      return null;
    }
  })
  .client((): ShowcasePage | null => null);

/**
 * Seeds the loader's batch during render, ahead of the wall's own `useShowcase`,
 * so the server HTML and the first client render agree on the covers.
 */
export function useSeedShowcase(page: ShowcasePage | null): void {
  const queryClient = useQueryClient();
  if (page) seedShowcase(queryClient, page);
}
