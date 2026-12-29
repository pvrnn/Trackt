import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { mediaKindEnum, userRoleEnum } from './enums.js';

/**
 * Auth tables follow better-auth's core schema (user/session/account/verification),
 * extended with Trackt profile fields. IDs are UUIDs — better-auth is configured with
 * a UUID generateId so these stay shard-friendly (PRD §5).
 */

export const users = pgTable(
  'user',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    // Trackt profile fields (PRD §3.4, §7)
    username: text('username').unique(),
    /** Raw-cased username as typed at signup; `username` holds the lowercase form (better-auth username plugin). */
    displayUsername: text('display_username'),
    bio: text('bio'),
    preferredKinds: mediaKindEnum('preferred_kinds').array(),
    /** {"x": "https://x.com/…", "anilist": …} — platform keys from @trackt/shared SOCIAL_PLATFORMS. */
    socialLinks: jsonb('social_links').$type<Record<string, string>>().notNull().default({}),
    hiddenSocialLinks: jsonb('hidden_social_links')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    role: userRoleEnum('role').notNull().default('user'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // Typo-tolerant handle/name search for friend discovery (pg_trgm, extension
    // created in migration 0000).
    index('user_username_trgm_idx').using('gin', sql`${t.username} gin_trgm_ops`),
    index('user_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
  ],
);

export const sessions = pgTable(
  'session',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const accounts = pgTable(
  'account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('account_user_id_idx').on(t.userId),
    uniqueIndex('discord_login_identity')
      .on(t.accountId)
      .where(sql`${t.providerId} = 'discord'`),
    uniqueIndex('discord_login_owner')
      .on(t.userId)
      .where(sql`${t.providerId} = 'discord'`),
  ],
);

export const verifications = pgTable('verification', {
  id: uuid('id').primaryKey().defaultRandom(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const profileLayouts = pgTable('profile_layout', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  layout: jsonb('layout').notNull(),
});
