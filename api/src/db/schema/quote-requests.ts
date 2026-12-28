import { organisations } from './identity';
import { quotes } from './quotes';
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const timestamptz = (name: string) => integer(name, { mode: 'timestamp_ms' });

/** A website or tool allowed to send quote requests. The key itself is never stored. */
export const quoteRequestSources = sqliteTable('quote_request_sources', {
  id: text('id').$defaultFn(() => crypto.randomUUID()).primaryKey(),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  name: text('name').notNull(),
  keyHash: text('key_hash').notNull(),
  keyHint: text('key_hint').notNull(),
  createdBy: text('created_by').notNull(),
  windowStartedAt: timestamptz('window_started_at'),
  windowCount: integer('window_count').notNull().default(0),
  lastUsedAt: timestamptz('last_used_at'),
  revokedAt: timestamptz('revoked_at'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  check('quote_request_sources_window_count_check', sql`${table.windowCount} >= 0`),
  uniqueIndex('quote_request_sources_org_id_uidx').on(table.organisationId, table.id),
  uniqueIndex('quote_request_sources_key_hash_uidx').on(table.keyHash),
]);

export const quoteRequests = sqliteTable('quote_requests', {
  id: text('id').$defaultFn(() => crypto.randomUUID()).primaryKey(),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  sourceId: text('source_id').notNull(),
  externalId: text('external_id').notNull(),
  payloadHash: text('payload_hash').notNull(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  phone: text('phone'),
  message: text('message').notNull(),
  items: text('items', { mode: 'json' }).$type<Array<{ description: string; quantity: string }>>().notNull(),
  status: text('status', { enum: ['new', 'quoted', 'dismissed'] }).notNull().default('new'),
  quoteId: text('quote_id'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  check('quote_requests_status_check', sql`${table.status} IN ('new', 'quoted', 'dismissed')`),
  check('quote_requests_quoted_check', sql`(${table.status} = 'quoted') = (${table.quoteId} IS NOT NULL)`),
  uniqueIndex('quote_requests_org_id_uidx').on(table.organisationId, table.id),
  uniqueIndex('quote_requests_external_uidx').on(table.organisationId, table.sourceId, table.externalId),
  uniqueIndex('quote_requests_quote_uidx').on(table.organisationId, table.quoteId),
  index('quote_requests_org_created_idx').on(table.organisationId, table.createdAt),
  foreignKey({ columns: [table.organisationId, table.sourceId], foreignColumns: [quoteRequestSources.organisationId, quoteRequestSources.id] }).onDelete('restrict'),
  foreignKey({ columns: [table.organisationId, table.quoteId], foreignColumns: [quotes.organisationId, quotes.id] }).onDelete('restrict'),
]);
