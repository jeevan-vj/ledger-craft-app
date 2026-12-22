import { z } from 'zod';

export const receiptScanItemSchema = z.object({
  description: z.string(),
  quantity: z.string().regex(/^\d+(\.\d+)?$/),
  price: z.string().regex(/^\d+(\.\d+)?$/),
});

export const receiptScanResultSchema = z.object({
  merchantName: z.string().nullable(),
  date: z.string().nullable(),
  total: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(),
  tax: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(),
  subtotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(),
  items: z.array(receiptScanItemSchema),
  paymentMethod: z.enum(['cash', 'card', 'other']).nullable(),
  suggestedCategory: z.string().nullable(),
  confidence: z.number(),
  notes: z.string().nullable(),
  provider: z.enum(['openai', 'xai', 'workers-ai', 'azure-document-intelligence']).optional(),
});

export const scanReceiptRequestSchema = z
  .object({
    imageBase64: z.string().min(1).max(1_400_000),
    exactAmounts: z.boolean().optional(),
    contentType: z.string().min(1).optional(),
  })
  .strict();

export const chatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string().min(1),
});

export const chatCompletionRequestSchema = z
  .object({
    messages: z.array(chatMessageSchema).min(1),
  })
  .strict();

export const chatCompletionResponseSchema = z.object({
  content: z.string(),
});

export type ReceiptScanItemDto = z.infer<typeof receiptScanItemSchema>;
export type ReceiptScanResultDto = z.infer<typeof receiptScanResultSchema>;
export type ScanReceiptRequest = z.infer<typeof scanReceiptRequestSchema>;
export type ChatMessageDto = z.infer<typeof chatMessageSchema>;
export type ChatCompletionRequest = z.infer<typeof chatCompletionRequestSchema>;
export type ChatCompletionResponse = z.infer<typeof chatCompletionResponseSchema>;
