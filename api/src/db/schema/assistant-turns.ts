import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { conversations } from './conversations';
import { organisations, users } from './identity';

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' });

/** One row per assistant turn. The command is the request id or idempotency key, never the prompt. */
export const assistantTurns = sqliteTable('assistant_turns', {
  id: text('id').primaryKey(),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  userId: text('user_id').notNull().references(() => users.id),
  conversationId: text('conversation_id').notNull(),
  requestId: text('request_id').notNull(),
  idempotencyKey: text('idempotency_key'),
  status: text('status').notNull(),
  partsJson: text('parts_json').notNull().default('[]'),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
  updatedAt: timestamp('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
  finishedAt: timestamp('finished_at'),
}, (table) => [
  check('assistant_turns_status_check', sql`status IN ('queued', 'running', 'completed', 'failed', 'cancelled')`),
  uniqueIndex('assistant_turns_org_id_uidx').on(table.organisationId, table.id),
  index('assistant_turns_org_user_created_idx').on(table.organisationId, table.userId, table.createdAt),
  uniqueIndex('assistant_turns_idempotency_uidx').on(table.organisationId, table.userId, table.idempotencyKey),
  foreignKey({
    columns: [table.organisationId, table.conversationId],
    foreignColumns: [conversations.organisationId, conversations.id],
  }).onDelete('cascade'),
]);
