import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { media } from './media.js';
import { mediaKindEnum } from './enums.js';

// Only the central catalog needs a vector index. Instances run on plain Postgres.
function vectorColumns() {
  return {
    model: text('model').notNull(),
    embedding: real('embedding').array().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  };
}

export const mediaEmbedding = pgTable(
  'media_embedding',
  {
    mediaId: uuid('media_id')
      .primaryKey()
      .references(() => media.id, { onDelete: 'cascade' }),
    pickFeatures: jsonb('pick_features').$type<{
      metadata: Record<string, unknown>;
      targets: string[];
      genres: string[];
    }>(),
    contentHash: text('content_hash').notNull(),
    ...vectorColumns(),
  },
  (t) => [check('media_embedding_dimensions', sql`cardinality(${t.embedding}) = 384`)],
);

export const userTasteEmbedding = pgTable(
  'user_taste_embedding',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: mediaKindEnum('kind').notNull(),
    negative: boolean('negative').notNull(),
    samples: integer('samples').notNull(),
    ...vectorColumns(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.negative] }),
    check('user_taste_embedding_dimensions', sql`cardinality(${t.embedding}) = 384`),
    check('user_taste_embedding_samples', sql`${t.samples} > 0`),
  ],
);
