import { z } from 'zod';
import { customerSchema } from './customer';
import { containsControlCharacter } from './quote';

const singleLine = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => !containsControlCharacter(value), 'Cannot include line breaks or control characters');

/** Accepts 2 or "2.5". Stored as decimal text, like every other quantity. */
const requestedQuantity = z.union([z.number(), z.string().trim()])
  .transform(String)
  .refine((value) => /^\d{1,9}(\.\d{1,4})?$/.test(value) && Number(value) > 0, 'Enter a quantity above 0 with up to 4 decimal places');

/** Body another website sends to POST /api/public/quote-requests/:organisationId. */
export const quoteRequestWebhookSchema = z
  .object({
    requestId: singleLine(200),
    name: singleLine(120),
    email: z.string().trim().max(254).email(),
    phone: singleLine(40).nullable().optional(),
    message: z.string().trim().min(1).max(5000),
    items: z.array(z.object({
      description: singleLine(500),
      quantity: requestedQuantity.default('1'),
    }).strict()).max(50).default([]),
  })
  .strict();

export const quoteRequestWebhookResponseSchema = z.object({
  id: z.string().uuid(),
  duplicate: z.boolean(),
});

export const quoteRequestStatusSchema = z.enum(['new', 'quoted', 'dismissed']);

export const quoteRequestSchema = z.object({
  id: z.string().uuid(),
  sourceId: z.string().uuid(),
  sourceName: z.string(),
  requestId: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  message: z.string(),
  items: z.array(z.object({ description: z.string(), quantity: z.string() })),
  status: quoteRequestStatusSchema,
  quoteId: z.string().uuid().nullable(),
  quoteNumber: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const quoteRequestListQuerySchema = z.object({
  status: quoteRequestStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export const quoteRequestListResponseSchema = z.object({
  requests: z.array(quoteRequestSchema),
  counts: z.object({
    new: z.number().int(),
    quoted: z.number().int(),
    dismissed: z.number().int(),
  }),
});

/** Quoted is not settable here: a request becomes quoted when its quote is created. */
export const updateQuoteRequestStatusSchema = z.object({ status: z.enum(['new', 'dismissed']) }).strict();

export const quoteRequestCustomerResponseSchema = z.object({
  customer: customerSchema,
  created: z.boolean(),
});

export const createQuoteRequestSourceSchema = z.object({ name: singleLine(80) }).strict();

export const quoteRequestSourceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  keyHint: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string().min(1),
});

export const quoteRequestSourceListResponseSchema = z.object({
  webhookPath: z.string(),
  sources: z.array(quoteRequestSourceSchema),
});

/** The only response that ever contains the key. */
export const quoteRequestSourceCreatedResponseSchema = z.object({
  webhookPath: z.string(),
  key: z.string(),
  source: quoteRequestSourceSchema,
});

export type QuoteRequestWebhook = z.infer<typeof quoteRequestWebhookSchema>;
export type QuoteRequestWebhookResponse = z.infer<typeof quoteRequestWebhookResponseSchema>;
export type QuoteRequestStatus = z.infer<typeof quoteRequestStatusSchema>;
export type QuoteRequestDto = z.infer<typeof quoteRequestSchema>;
export type QuoteRequestListQuery = z.infer<typeof quoteRequestListQuerySchema>;
export type QuoteRequestListResponse = z.infer<typeof quoteRequestListResponseSchema>;
export type UpdateQuoteRequestStatus = z.infer<typeof updateQuoteRequestStatusSchema>;
export type QuoteRequestCustomerResponse = z.infer<typeof quoteRequestCustomerResponseSchema>;
export type CreateQuoteRequestSource = z.infer<typeof createQuoteRequestSourceSchema>;
export type QuoteRequestSourceDto = z.infer<typeof quoteRequestSourceSchema>;
export type QuoteRequestSourceListResponse = z.infer<typeof quoteRequestSourceListResponseSchema>;
export type QuoteRequestSourceCreatedResponse = z.infer<typeof quoteRequestSourceCreatedResponseSchema>;
