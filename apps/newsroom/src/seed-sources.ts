import { createCatalogAdmin } from './catalog-admin-client.js';
import { loadNewsroomEnv } from './env.js';
import { registerStartingSources } from './sources/starting.js';

/**
 * `pnpm --filter @trackt/newsroom sources:seed` — registers the starting set of
 * sources. Registration is idempotent on the feed URL, so this can be re-run,
 * but it re-enables any of them that was turned off.
 */
const env = loadNewsroomEnv();
const admin = createCatalogAdmin({ baseUrl: env.catalogUrl, token: env.catalogAdminToken });
for (const registered of await registerStartingSources(admin)) {
  console.log(`${registered.enabled ? '✓' : '·'} ${registered.name} → ${registered.feedUrl}`);
}
