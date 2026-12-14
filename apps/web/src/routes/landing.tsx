import { createFileRoute, redirect } from '@tanstack/react-router';
import { hasSession } from '../lib/session-redirect';
import { loadShowcaseForRender } from '../lib/showcase-ssr';
import { Landing } from './index';

/** The landing page, also reachable at `/landing` (same session redirect as `/`). */
export const Route = createFileRoute('/landing')({
  beforeLoad: async () => {
    if (await hasSession()) throw redirect({ to: '/home', replace: true });
  },
  loader: () => loadShowcaseForRender(),
  component: Landing,
});
