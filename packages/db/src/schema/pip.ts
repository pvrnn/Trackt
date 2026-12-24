import { date, integer, pgTable, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth.js';

export const pipUsage = pgTable('pip_usage', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  month: date('month').notNull(),
  questions: integer('questions').notNull(),
});
