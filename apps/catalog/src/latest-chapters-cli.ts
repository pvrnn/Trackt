/**
 * `pnpm --filter @trackt/catalog chapters:refresh [--limit <n>]`
 *
 * Refreshes `metadata.latestChapter` on ongoing manga and webtoons. Meant to run
 * on a schedule (daily is plenty): a full pass is one to three requests per work.
 * In the deployed image: `node apps/catalog/dist/latest-chapters-cli.js`.
 */
import { EnvValidationError, loadCatalogEnv } from '@trackt/shared';
import { createCatalogDb } from './db/index.js';
import { refreshLatestChapters } from './latest-chapters.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const limitAt = args.indexOf('--limit');
  const limit = limitAt >= 0 ? Number(args[limitAt + 1]) : undefined;
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
    console.error('usage: chapters:refresh [--limit <n>]');
    process.exit(1);
  }

  let env;
  try {
    env = loadCatalogEnv();
  } catch (error) {
    if (error instanceof EnvValidationError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  // No migrations here: the service applies its own on boot, and this branch's may be ahead of it.
  const db = createCatalogDb(env.DATABASE_URL, { max: 2 });
  try {
    const report = await refreshLatestChapters(db, { limit, log: (line) => console.log(line) });
    console.log(
      `checked ${report.checked}: ${report.updated} updated, ${report.unmatched} without a source, ` +
        `${report.failed.length} failed`,
    );
    for (const failed of report.failed.slice(0, 5)) console.error(`${failed.id}: ${failed.error}`);
  } finally {
    await db.$client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
