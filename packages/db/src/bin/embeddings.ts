import { createInterface } from 'node:readline';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  createDb,
  history,
  media,
  mediaEmbedding,
  tasteVectors,
  users,
  userTasteEmbedding,
} from '../index.js';

const db = createDb(process.env.DATABASE_URL ?? 'postgres://trackt:trackt@localhost:5432/trackt');

async function importSnapshot() {
  const known = await db
    .select({ id: media.id })
    .from(media)
    .where(
      and(eq(media.source, 'provider'), isNull(media.deletedAt), eq(media.moderation, 'verified')),
    );
  const wanted = new Set(known.map(({ id }) => id));
  const records = new Map<string, typeof mediaEmbedding.$inferInsert>();
  let model = '';
  let expected = 0;
  let received = 0;
  let previousId = '';
  for await (const line of createInterface({ input: process.stdin })) {
    if (!model) {
      const [version, count] = line.split('\t');
      if (!version || !Number.isSafeInteger(Number(count)) || Number(count) <= 0) {
        throw new Error('Invalid catalog vector snapshot header');
      }
      model = version;
      expected = Number(count);
      continue;
    }
    received++;
    const [mediaId, contentHash, raw, extra] = line.split('\t');
    if (!mediaId || mediaId <= previousId || !contentHash || !raw) {
      throw new Error('Incomplete or unordered catalog snapshot');
    }
    previousId = mediaId;
    if (!wanted.has(mediaId)) continue;
    const embedding: unknown = JSON.parse(raw);
    if (
      !Array.isArray(embedding) ||
      embedding.length !== 384 ||
      !embedding.every(Number.isFinite) ||
      Math.abs(Math.hypot(...embedding) - 1) > 0.0001
    ) {
      throw new Error('Invalid catalog vector');
    }
    // Hex keeps COPY's text escaping out of the JSON document.
    const pickFeatures = extra ? JSON.parse(Buffer.from(extra, 'hex').toString('utf8')) : null;
    if (
      extra &&
      (!Array.isArray(pickFeatures?.genres) ||
        !pickFeatures.genres.every((g: unknown) => typeof g === 'string') ||
        !Array.isArray(pickFeatures.targets) ||
        !pickFeatures.targets.every((id: unknown) => typeof id === 'string') ||
        !pickFeatures.metadata ||
        typeof pickFeatures.metadata !== 'object' ||
        Array.isArray(pickFeatures.metadata))
    )
      throw new Error('Invalid pick features');
    records.set(mediaId, { mediaId, model, contentHash, embedding, pickFeatures });
  }
  if (!model || received !== expected || !records.size)
    throw new Error('Incomplete or unmatched catalog snapshot');
  const batch = [...records.values()];
  await db.transaction(async (tx) => {
    const ids = [...records.keys()].join(',');
    await tx.execute(
      sql`DELETE FROM media_embedding WHERE media_id <> ALL(string_to_array(${ids}, ',')::uuid[])`,
    );
    for (let i = 0; i < batch.length; i += 256) {
      await tx
        .insert(mediaEmbedding)
        .values(batch.slice(i, i + 256))
        .onConflictDoUpdate({
          target: mediaEmbedding.mediaId,
          set: {
            model: sql`excluded.model`,
            contentHash: sql`excluded.content_hash`,
            embedding: sql`excluded.embedding`,
            pickFeatures: sql`excluded.pick_features`,
            updatedAt: sql`now()`,
          },
          setWhere: sql`media_embedding.model <> excluded.model OR media_embedding.content_hash <> excluded.content_hash OR media_embedding.pick_features IS DISTINCT FROM excluded.pick_features`,
        });
    }
  });
  console.log(`Matched ${batch.length} of ${known.length} local provider works`);
}

async function refreshProfiles() {
  const vectors = await db
    .select({
      mediaId: mediaEmbedding.mediaId,
      embedding: mediaEmbedding.embedding,
      model: mediaEmbedding.model,
    })
    .from(mediaEmbedding);
  const model = vectors[0]?.model;
  if (!model || vectors.some((v) => v.model !== model))
    throw new Error('Expected one embedding model');
  const byId = new Map(vectors.map((v) => [v.mediaId, v.embedding]));
  let count = 0;
  for (const { id } of await db.select({ id: users.id }).from(users)) {
    const groups = tasteVectors(await history(db, id), byId);
    await db.transaction(async (tx) => {
      await tx.delete(userTasteEmbedding).where(eq(userTasteEmbedding.userId, id));
      if (groups.length) {
        await tx
          .insert(userTasteEmbedding)
          .values(groups.map((group) => ({ ...group, userId: id, model })));
      }
    });
    count += groups.length;
  }
  console.log(`Built ${count} taste vectors`);
}

try {
  if (process.argv.includes('--import')) await importSnapshot();
  await refreshProfiles();
} finally {
  await db.$client.end();
}
