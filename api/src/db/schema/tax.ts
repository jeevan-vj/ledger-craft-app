import { organisations, users } from './identity';
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const timestamptz = (name: string) => integer(name, { mode: 'timestamp_ms' });
// Decimal values remain exact strings; arithmetic belongs to the server decimal helpers.
const money = (name: string) => text(name);

export const taxConfigurations = sqliteTable('tax_configurations', {
  id: text('id').$defaultFn(() => crypto.randomUUID()).primaryKey(),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  userId: text('user_id').notNull().references(() => users.id),
  countryCode: text('country_code').notNull().default('NZ'),
  taxType: text('tax_type').notNull(),
  taxRate: money('tax_rate').notNull(),
  taxName: text('tax_name').notNull(),
  appliesToServices: integer('applies_to_services', { mode: 'boolean' }).notNull().default(true),
  appliesToGoods: integer('applies_to_goods', { mode: 'boolean' }).notNull().default(true),
  effectiveFrom: text('effective_from').notNull(),
  effectiveTo: text('effective_to'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  check('tax_configurations_tax_type_check', sql`tax_type IN ('GST', 'VAT', 'Sales_Tax')`),
  uniqueIndex('tax_configurations_org_id_uidx').on(table.organisationId, table.id),
  index('tax_configurations_org_idx').on(table.organisationId),
]);

export const taxReturns = sqliteTable('tax_returns', {
  id: text('id').$defaultFn(() => crypto.randomUUID()).primaryKey(),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  userId: text('user_id').notNull().references(() => users.id),
  periodStart: text('period_start').notNull(),
  periodEnd: text('period_end').notNull(),
  returnType: text('return_type').notNull(),
  totalSales: money('total_sales').notNull().default('0'),
  totalPurchases: money('total_purchases').notNull().default('0'),
  gstOnSales: money('gst_on_sales').notNull().default('0'),
  gstOnPurchases: money('gst_on_purchases').notNull().default('0'),
  netGst: money('net_gst').notNull().default('0'),
  status: text('status').notNull().default('draft'),
  submittedAt: timestamptz('submitted_at'),
  irdReference: text('ird_reference'),
  returnData: text('return_data', { mode: 'json' }),
  supersededAt: timestamptz('superseded_at'),
  reopenReason: text('reopen_reason'),
  /** Accountant review. Separate from `status`, where 'approved' already counts as filed. */
  reviewStatus: text('review_status', { enum: ['prepared', 'sent_for_review', 'approved'] }).notNull().default('prepared'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  check('tax_returns_return_type_check', sql`return_type IN ('GST', 'Income_Tax', 'PAYE')`),
  check('tax_returns_status_check', sql`status IN ('draft', 'submitted', 'approved', 'rejected')`),
  check('tax_returns_review_status_check', sql`review_status IN ('prepared', 'sent_for_review', 'approved')`),
  uniqueIndex('tax_returns_org_id_uidx').on(table.organisationId, table.id),
  index('tax_returns_org_idx').on(table.organisationId),
]);

export const taxAdjustments = sqliteTable('tax_adjustments', {
  id: text('id').$defaultFn(() => crypto.randomUUID()).primaryKey(),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  userId: text('user_id').notNull().references(() => users.id),
  taxReturnId: text('tax_return_id'),
  adjustmentType: text('adjustment_type').notNull(),
  description: text('description').notNull(),
  amount: money('amount').notNull(),
  taxImpact: money('tax_impact').notNull().default('0'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  check('tax_adjustments_type_check', sql`adjustment_type IN ('bad_debt', 'capital_goods', 'correction', 'other')`),
  uniqueIndex('tax_adjustments_org_id_uidx').on(table.organisationId, table.id),
  index('tax_adjustments_org_idx').on(table.organisationId),
  foreignKey({ columns: [table.organisationId, table.taxReturnId], foreignColumns: [taxReturns.organisationId, taxReturns.id] }).onDelete('restrict'),
]);

export const salesTaxReclassifications = sqliteTable('sales_tax_reclassifications', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  actorId: text('actor_id').notNull().references(() => users.id),
  action: text('action').notNull(),
  taxCode: text('tax_code'),
  reason: text('reason').notNull(),
  lineIds: text('line_ids', { mode: 'json' }).$type<string[]>().notNull(),
  previousCodes: text('previous_codes', { mode: 'json' }).$type<Record<string, string | null>>().notNull(),
  beforeImpact: text('before_impact', { mode: 'json' }).notNull(),
  afterImpact: text('after_impact', { mode: 'json' }).notNull(),
  periodImpacts: text('period_impacts', { mode: 'json' }).notNull(),
  undoneAt: timestamptz('undone_at'),
  undoOfId: text('undo_of_id'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('sales_tax_reclassifications_org_id_uidx').on(table.organisationId, table.id),
  index('sales_tax_reclassifications_org_idx').on(table.organisationId),
  check('sales_tax_reclassifications_action_check', sql`${table.action} IN ('apply', 'undo')`),
  check('sales_tax_reclassifications_code_check', sql`${table.taxCode} IS NULL OR ${table.taxCode} IN ('zero_rated', 'exempt')`),
]);

export const customsGstEntries = sqliteTable('customs_gst_entries', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  userId: text('user_id').notNull().references(() => users.id),
  invoiceDate: text('invoice_date').notNull(),
  paymentDate: text('payment_date'),
  amount: money('amount').notNull(),
  reference: text('reference').notNull(),
  description: text('description').notNull(),
  status: text('status').notNull().default('open'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('customs_gst_entries_org_id_uidx').on(table.organisationId, table.id),
  index('customs_gst_entries_org_idx').on(table.organisationId),
  check('customs_gst_entries_status_check', sql`${table.status} IN ('open', 'void')`),
  check('customs_gst_entries_amount_check', sql`${table.amount} <> '' AND ${table.amount} NOT GLOB '*[^0-9.]*' AND ${table.amount} GLOB '[0-9]*' AND ${table.amount} NOT LIKE '%.' AND length(${table.amount}) - length(replace(${table.amount}, '.', '')) <= 1`),
]);

export const gstReturnAuditEvents = sqliteTable('gst_return_audit_events', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  taxReturnId: text('tax_return_id').notNull(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  reason: text('reason').notNull(),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('gst_return_audit_events_org_id_uidx').on(table.organisationId, table.id),
  index('gst_return_audit_events_org_idx').on(table.organisationId),
  foreignKey({ columns: [table.organisationId, table.taxReturnId], foreignColumns: [taxReturns.organisationId, taxReturns.id] }).onDelete('restrict'),
  check('gst_return_audit_events_action_check', sql`${table.action} IN ('reopen', 'send_for_review', 'approve', 'return_to_prepared', 'approval_invalidated')`),
]);

export const gstPeriodCorrections = sqliteTable('gst_period_corrections', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  actorId: text('actor_id').notNull().references(() => users.id),
  originalTaxReturnId: text('original_tax_return_id').notNull(),
  originalPeriodStart: text('original_period_start').notNull(),
  originalPeriodEnd: text('original_period_end').notNull(),
  targetPeriodStart: text('target_period_start').notNull(),
  targetPeriodEnd: text('target_period_end').notNull(),
  sourceType: text('source_type').notNull(),
  sourceId: text('source_id').notNull(),
  action: text('action').notNull(),
  kind: text('kind').notNull(),
  amount: money('amount').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('pending'),
  resolution: text('resolution'),
  includedTaxReturnId: text('included_tax_return_id'),
  resolvedAt: timestamptz('resolved_at'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('gst_period_corrections_org_id_uidx').on(table.organisationId, table.id),
  index('gst_period_corrections_org_idx').on(table.organisationId),
  index('gst_period_corrections_org_target_idx').on(table.organisationId, table.targetPeriodStart, table.targetPeriodEnd),
  foreignKey({ columns: [table.organisationId, table.originalTaxReturnId], foreignColumns: [taxReturns.organisationId, taxReturns.id] }).onDelete('restrict'),
  foreignKey({ columns: [table.organisationId, table.includedTaxReturnId], foreignColumns: [taxReturns.organisationId, taxReturns.id] }).onDelete('restrict'),
  check('gst_period_corrections_source_check', sql`${table.sourceType} IN ('invoice', 'bill', 'expense', 'credit_note', 'payment', 'bill_payment', 'customs_gst')`),
  check('gst_period_corrections_action_check', sql`${table.action} IN ('added', 'changed', 'voided')`),
  check('gst_period_corrections_kind_check', sql`${table.kind} IN ('output', 'input')`),
  check('gst_period_corrections_status_check', sql`${table.status} IN ('pending', 'included', 'resolved', 'withdrawn')`),
  check('gst_period_corrections_resolution_check', sql`${table.resolution} IS NULL OR ${table.resolution} IN ('amend_in_myir')`),
]);

export const gstCorrectionEvents = sqliteTable('gst_correction_events', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  correctionId: text('correction_id').notNull(),
  actorId: text('actor_id').notNull().references(() => users.id),
  action: text('action').notNull(),
  reason: text('reason').notNull(),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('gst_correction_events_org_id_uidx').on(table.organisationId, table.id),
  index('gst_correction_events_org_idx').on(table.organisationId),
  foreignKey({ columns: [table.organisationId, table.correctionId], foreignColumns: [gstPeriodCorrections.organisationId, gstPeriodCorrections.id] }).onDelete('restrict'),
  check('gst_correction_events_action_check', sql`${table.action} IN ('recorded', 'included', 'resolved', 'withdrawn')`),
]);

export const gstWorkflowSettings = sqliteTable('gst_workflow_settings', {
  organisationId: text('organisation_id').primaryKey().references(() => organisations.id),
  requireAccountantReview: integer('require_accountant_review', { mode: 'boolean' }).notNull().default(false),
  remindersEnabled: integer('reminders_enabled', { mode: 'boolean' }).notNull().default(true),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
});

/** `userId` is an Identity user who may not have a row in this ledger's `users` table yet. */
export const gstReminderOptOuts = sqliteTable('gst_reminder_opt_outs', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  userId: text('user_id').notNull(),
  optOut: integer('opt_out', { mode: 'boolean' }).notNull().default(true),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('gst_reminder_opt_outs_org_user_uidx').on(table.organisationId, table.userId),
]);

export const gstReminderLogs = sqliteTable('gst_reminder_logs', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  periodStart: text('period_start').notNull(),
  periodEnd: text('period_end').notNull(),
  dueDate: text('due_date').notNull(),
  offsetDays: integer('offset_days').notNull(),
  recipientUserId: text('recipient_user_id').notNull(),
  status: text('status', { enum: ['sending', 'sent', 'skipped', 'failed'] }).notNull(),
  reason: text('reason'),
  attempts: integer('attempts').notNull().default(1),
  lastAttemptAt: timestamptz('last_attempt_at').notNull(),
  sentAt: timestamptz('sent_at'),
  createdAt: timestamptz('created_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('gst_reminder_logs_delivery_uidx').on(table.organisationId, table.periodStart, table.periodEnd, table.offsetDays, table.recipientUserId),
  check('gst_reminder_logs_offset_check', sql`${table.offsetDays} IN (7, 1)`),
  check('gst_reminder_logs_status_check', sql`${table.status} IN ('sending', 'sent', 'skipped', 'failed')`),
]);

/** Answers the tax set-aside estimate cannot read from the ledger. One row per tax year. */
export const taxEstimateInputs = sqliteTable('tax_estimate_inputs', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  organisationId: text('organisation_id').notNull().references(() => organisations.id),
  taxYear: integer('tax_year').notNull(),
  otherIncome: text('other_income').notNull().default('0.00'),
  lastYearResidualTax: text('last_year_residual_tax'),
  provisionalTaxPaid: text('provisional_tax_paid').notNull().default('0.00'),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamptz('updated_at').default(sql`(unixepoch() * 1000)`).notNull(),
}, (table) => [
  uniqueIndex('tax_estimate_inputs_org_year_uidx').on(table.organisationId, table.taxYear),
]);
