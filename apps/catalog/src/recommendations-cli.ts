import { loadCatalogEnv } from '@trackt/shared';
import { createCatalogDb, runCatalogMigrations } from './db/index.js';
import { refreshRecommendations } from './recommendation-build.js';

const { DATABASE_URL } = loadCatalogEnv();
await runCatalogMigrations(DATABASE_URL);
const db = createCatalogDb(DATABASE_URL, { max: 1 });
try {
  const start = Date.now();
  await refreshRecommendations(db, (done, total) => {
    if (done % 5000 === 0 || done === total)
      console.log(`${done}/${total} in ${Math.round((Date.now() - start) / 1000)}s`);
  });
} finally {
  await db.$client.end();
}
