import { describe, expect, it } from 'vitest';
import {
  addConversationMessageRequestSchema,
  assistantConversationSummarySchema,
  createConversationRequestSchema,
  updateConversationRequestSchema,
} from './conversation';

describe('conversation contracts', () => {
  it('rejects ownership ids on create and message', () => {
    expect(
      createConversationRequestSchema.safeParse({
        title: 'GST help',
        organisationId: '11111111-1111-1111-1111-111111111111',
      }).success,
    ).toBe(false);
    expect(
      addConversationMessageRequestSchema.safeParse({
        role: 'user',
        content: 'hello',
        userId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      }).success,
    ).toBe(false);
    expect(
      updateConversationRequestSchema.safeParse({
        status: 'completed',
        organisationId: '11111111-1111-1111-1111-111111111111',
      }).success,
    ).toBe(false);
  });

  it('accepts an assistant summary and rejects an ownership id', () => {
    expect(assistantConversationSummarySchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Assistant',
      updatedAt: '2026-11-09T01:00:00.000Z',
      snippet: 'Invoice Sarah for plumbing',
    }).snippet).toBe('Invoice Sarah for plumbing');
    expect(assistantConversationSummarySchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Assistant',
      updatedAt: '2026-11-09T01:00:00.000Z',
      snippet: 'Invoice Sarah',
      organisationId: '22222222-2222-4222-8222-222222222222',
    }).success).toBe(false);
  });
});
