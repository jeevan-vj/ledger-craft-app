import { z } from 'zod';
import { invoiceLineTaxSchema } from './invoice';
import { positiveAmountAtMostTwoDecimals } from './positive-amount';
import { salesTaxCodeSchema } from './sales-tax-code';

const money = z.string().regex(/^\d+(\.\d+)?$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const gstRate = invoiceLineTaxSchema.shape.rate;

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const dayOfMonth = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === dayOfMonth;
}

const calendarDay = day.refine(isCalendarDate, 'Enter a real date');

export const assistantQuickPickSchema = z.object({
  type: z.literal('quick_picks'),
  field: z.enum(['customerId', 'itemId']),
  prompt: z.string().min(1).max(200),
  options: z.array(z.object({
    id: z.string().uuid(),
    label: z.string().min(1).max(200),
    /** Secondary line, such as the customer's email or an item's price ("$95.00 / hr"). */
    subtitle: z.string().min(1).max(120).optional(),
  }).strict()).max(8),
  /** A last row for an answer that is not in the list. It never acts on its own; the client asks first. */
  allowCustom: z.object({
    action: z.enum(['new_customer', 'custom_item']),
    label: z.string().min(1).max(80),
  }).strict().optional(),
}).strict();

/**
 * No customer matched: the client offers a form to add one, prefilled with this name. Adding needs a tap.
 * An empty name means the business has no customers yet; only clients that list `suggested_replies` get one.
 */
export const assistantNewCustomerSchema = z.object({
  type: z.literal('new_customer'),
  name: z.string().max(200),
}).strict();

/**
 * Tappable next replies shown above the composer. `send` posts the message as the owner's
 * next turn; `prefill` puts it in the composer for the owner to finish. Neither saves anything.
 */
export const assistantSuggestedRepliesSchema = z.object({
  type: z.literal('suggested_replies'),
  replies: z.array(z.object({
    label: z.string().min(1).max(80),
    message: z.string().min(1).max(200),
    mode: z.enum(['send', 'prefill']).optional(),
  }).strict()).min(1).max(6),
}).strict();

export const assistantLinkSchema = z.object({
  type: z.literal('link'),
  href: z.string().regex(/^\/[a-z0-9/-]*$/),
  label: z.string().min(1).max(80),
}).strict();

export const assistantTextSchema = z.object({
  type: z.literal('text'),
  text: z.string().min(1).max(500),
}).strict();

export const assistantProposalLineSchema = z.object({
  description: z.string().min(1).max(200),
  quantity: z.string().regex(/^\d+(\.\d+)?$/),
  rate: money.nullable(),
  unit: z.string().min(1).max(20).nullable(),
  itemId: z.string().uuid().nullable(),
  missing: z.array(z.string().min(1).max(40)).max(5),
  taxCode: salesTaxCodeSchema.optional(),
}).strict();

export const assistantProposalSchema = z.object({
  id: z.string().uuid(),
  /** For a quote, `dueDate` is the day the quote is valid until. */
  kind: z.enum(['invoice', 'quote']),
  status: z.enum(['ready', 'needs_input']),
  customerId: z.string().uuid().nullable(),
  customerName: z.string().min(1).max(200).nullable(),
  date: day,
  dueDate: day.nullable(),
  taxInclusive: z.boolean().nullable(),
  taxRate: z.string().regex(/^\d+(\.\d+)?$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  notes: z.string().max(1000).nullable(),
  lines: z.array(assistantProposalLineSchema).min(1).max(20),
  missing: z.array(z.string().min(1).max(40)).max(20),
  totals: z.object({
    subtotal: money,
    taxAmount: money,
    total: money,
  }).strict().nullable(),
  actions: z.object({
    saveDraft: z.literal(true),
    send: z.literal(false),
  }).strict(),
}).strict();

export const assistantProposalPartSchema = z.object({
  type: z.literal('proposal'),
  proposal: assistantProposalSchema,
}).strict();

const cardName = z.string().min(1).max(200);
const currencyCode = z.string().regex(/^[A-Z]{3}$/);

const assistantExpenseCardSchema = z.object({
  kind: z.literal('expense'),
  description: cardName.nullable(),
  /** What was paid, including any GST. */
  amount: positiveAmountAtMostTwoDecimals.nullable(),
  date: calendarDay,
  vendorName: cardName.nullable(),
  currency: currencyCode,
  /** Null until the owner chooses. Never guessed. */
  gst: z.enum(['included', 'none']).nullable(),
  gstRate: z.string().regex(/^\d+(\.\d+)?$/),
  categoryId: z.string().uuid().nullable(),
  categories: z.array(z.object({ id: z.string().uuid(), name: cardName }).strict()).max(12),
}).strict();

const invoiceCardFields = {
  invoiceId: z.string().uuid(),
  invoiceNumber: z.string().min(1).max(100),
  customerName: cardName,
  balanceDue: money,
  currency: currencyCode,
};

const assistantPaymentCardSchema = z.object({
  kind: z.literal('payment'),
  ...invoiceCardFields,
  amount: positiveAmountAtMostTwoDecimals,
  date: calendarDay,
}).strict();

const assistantReminderCardSchema = z.object({
  kind: z.literal('reminder'),
  ...invoiceCardFields,
  customerEmail: z.string().max(320).nullable(),
  dueDate: day,
  daysOverdue: z.number().int().min(0),
  subject: z.string().min(1).max(200),
  /** Plain text. The client escapes it with `assistantReminderHtml` before sending. */
  message: z.string().min(1).max(1_000),
}).strict();

const assistantInvoiceCardSchema = z.object({
  kind: z.literal('invoice'),
  invoiceId: z.string().uuid(),
}).strict();

/**
 * Something the owner can finish with a tap. A card never acts on its own: the client calls the
 * normal endpoint after the tap, using `id` in the Idempotency-Key so a repeat cannot act twice.
 */
export const assistantCardPartSchema = z.object({
  type: z.literal('card'),
  id: z.string().uuid(),
  card: z.discriminatedUnion('kind', [
    assistantExpenseCardSchema,
    assistantPaymentCardSchema,
    assistantReminderCardSchema,
    assistantInvoiceCardSchema,
  ]),
}).strict();

export function assistantCardKey(cardId: string): string {
  return `assistant-card-${cardId}`;
}

/** Turns the reviewed plain-text reminder into the HTML body the reminder endpoint takes. */
export function assistantReminderHtml(message: string): string {
  const escaped = message.trim()
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return escaped.split(/\n{2,}/).map((paragraph) => `<p>${paragraph.replace(/\n/g, '<br>')}</p>`).join('');
}

export const saveAssistantExpenseRequestSchema = z.object({
  description: z.string().trim().min(1).max(200),
  amount: positiveAmountAtMostTwoDecimals,
  date: calendarDay,
  vendorName: z.string().trim().min(1).max(200).nullable(),
  categoryId: z.string().uuid().nullable(),
  /** `included`: the server works the GST out of the amount at the business rate. */
  gst: z.enum(['included', 'none']),
}).strict();

export const assistantPartSchema = z.discriminatedUnion('type', [
  assistantTextSchema,
  assistantQuickPickSchema,
  assistantNewCustomerSchema,
  assistantLinkSchema,
  assistantProposalPartSchema,
  assistantSuggestedRepliesSchema,
  assistantCardPartSchema,
]);

/** First things to tap in an empty chat, chosen from what the business has open right now. */
export const assistantStartersResponseSchema = z.object({
  replies: assistantSuggestedRepliesSchema.shape.replies,
}).strict();

export const assistantTurnRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2_000),
  /** The customer tapped on the unsaved card this message continues. The server cannot see that tap otherwise. */
  pickedCustomerId: z.string().uuid().optional(),
}).strict();

export const assistantTurnResponseSchema = z.object({
  conversationId: z.string().uuid(),
  parts: z.array(assistantPartSchema).min(1).max(30),
  turnId: z.string().uuid().optional(),
}).strict();

export const assistantTurnStatusSchema = z.object({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'cancelled']),
  parts: z.array(assistantPartSchema).max(30),
  error: z.object({
    code: z.string().min(1).max(80),
    message: z.string().min(1).max(500),
  }).strict().nullable(),
}).strict();

const assistantStreamSequence = z.number().int().positive().max(10_000);
const assistantToolName = z.string().regex(/^[a-z0-9_]{1,80}$/);

export const assistantStreamEventSchema = z.discriminatedUnion('type', [
  z.object({
    sequence: assistantStreamSequence,
    type: z.literal('turn.started'),
    conversationId: z.string().uuid(),
    turnId: z.string().uuid().optional(),
  }).strict(),
  z.object({
    sequence: assistantStreamSequence,
    type: z.literal('tool.started'),
    name: assistantToolName,
  }).strict(),
  z.object({
    sequence: assistantStreamSequence,
    type: z.literal('tool.result'),
    parts: z.array(assistantPartSchema).min(1).max(30),
  }).strict(),
  z.object({
    sequence: assistantStreamSequence,
    type: z.literal('text.delta'),
    text: z.string().min(1).max(4_000),
  }).strict(),
  z.object({
    sequence: assistantStreamSequence,
    type: z.literal('turn.completed'),
    conversationId: z.string().uuid(),
    parts: z.array(assistantPartSchema).min(1).max(30),
    turnId: z.string().uuid().optional(),
  }).strict(),
  z.object({
    sequence: assistantStreamSequence,
    type: z.literal('turn.failed'),
    code: z.string().min(1).max(80),
    message: z.string().min(1).max(500),
    conversationId: z.string().uuid().optional(),
  }).strict(),
]);

export const saveAssistantDraftEditsSchema = z.object({
  customerId: z.string().uuid().optional(),
  issueDate: calendarDay.optional(),
  dueDate: calendarDay.optional(),
  taxInclusive: z.boolean().optional(),
  taxRate: gstRate.optional(),
  notes: z.string().max(1000).nullable().optional(),
  lines: z.array(z.object({
    description: z.string().trim().min(1).max(200),
    quantity: money,
    rate: money,
    unit: z.string().min(1).max(20).nullable().optional(),
    itemId: z.string().uuid().nullable().optional(),
    taxRate: gstRate.optional(),
    taxCode: salesTaxCodeSchema.optional(),
  }).strict()).min(1).max(20).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.issueDate && value.dueDate && value.dueDate < value.issueDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Due date can't be before the invoice date",
      path: ['dueDate'],
    });
  }
});

export const saveAssistantDraftRequestSchema = z.object({
  conversationId: z.string().uuid(),
  proposalId: z.string().uuid(),
  edits: saveAssistantDraftEditsSchema.optional(),
}).strict();

export const previewAssistantProposalRequestSchema = z.object({
  conversationId: z.string().uuid(),
  edits: saveAssistantDraftEditsSchema.optional(),
}).strict();

export const previewAssistantProposalResponseSchema = z.object({
  proposalId: z.string().uuid(),
  date: calendarDay,
  dueDate: calendarDay.nullable(),
  taxInclusive: z.boolean().nullable(),
  taxRate: z.string().regex(/^\d+(\.\d+)?$/),
  lines: z.array(z.object({
    description: z.string().min(1).max(200),
    quantity: money,
    rate: money.nullable(),
    taxRate: z.string().regex(/^\d+(\.\d+)?$/),
    tax: money.nullable(),
    total: money.nullable(),
  }).strict()).max(20),
  subtotal: money.nullable(),
  taxAmount: money.nullable(),
  total: money.nullable(),
  errors: z.array(z.object({
    field: z.string().min(1).max(80),
    message: z.string().min(1).max(200),
  }).strict()).max(40),
}).strict();

export type AssistantPart = z.infer<typeof assistantPartSchema>;
export type AssistantQuickPick = z.infer<typeof assistantQuickPickSchema>;
export type AssistantSuggestedReply = z.infer<typeof assistantSuggestedRepliesSchema>['replies'][number];
export type AssistantProposal = z.infer<typeof assistantProposalSchema>;
export type AssistantCardPart = z.infer<typeof assistantCardPartSchema>;
export type AssistantCard = AssistantCardPart['card'];
export type AssistantCardOf<K extends AssistantCard['kind']> = Extract<AssistantCard, { kind?: K }>;
export type SaveAssistantExpenseRequest = z.infer<typeof saveAssistantExpenseRequestSchema>;
export type AssistantStartersResponse = z.infer<typeof assistantStartersResponseSchema>;
export type AssistantTurnRequest = z.infer<typeof assistantTurnRequestSchema>;
export type AssistantTurnResponse = z.infer<typeof assistantTurnResponseSchema>;
export type AssistantTurnStatus = z.infer<typeof assistantTurnStatusSchema>;
export type AssistantStreamEvent = z.infer<typeof assistantStreamEventSchema>;
export type SaveAssistantDraftRequest = z.infer<typeof saveAssistantDraftRequestSchema>;
export type PreviewAssistantProposalRequest = z.infer<typeof previewAssistantProposalRequestSchema>;
export type PreviewAssistantProposalResponse = z.infer<typeof previewAssistantProposalResponseSchema>;
