import type { AssistantPart } from '@ledgercraft/contracts';

/**
 * Fixed, server-written guidance for a turn that ended with no tool result.
 * The intent is read from the user's own message with narrow patterns, and the
 * reply is static text: nothing the model wrote is ever echoed back.
 */

export const ASSISTANT_FALLBACK_PARTS: readonly AssistantPart[] = [
  { type: 'text', text: 'Tell me what you want to do, or use the Invoices screen.' },
  { type: 'link', href: '/invoices', label: 'Invoices' },
];

export const INVOICE_GUIDANCE_TEXT = "To draft an invoice, tell me who it's for, what you did, the rate (plus or including GST), and when it's due — for example: **Invoice Sarah Chen for 2 hours plumbing at $95 plus GST, due Friday**.";

export const QUOTE_GUIDANCE_TEXT = "Quotes are managed on the Quotes screen — create, send, and convert them to invoices there. I can draft invoices here; try **Invoice Sarah Chen for 2 hours plumbing at $95 plus GST, due Friday**.";

export const HELP_GUIDANCE_TEXT = [
  'Here is what I can do:',
  '- **Draft invoices** — "Invoice Sarah Chen for 2 hours plumbing at $95 plus GST, due Friday"',
  '- **Check who owes you money** and overdue balances — "Who owes me money?"',
  '- **Give a business summary** — "Give me a business summary"',
  '- **Show financial reports** — Profit & Loss, GST, Balance Sheet, Cash Flow, Aged Receivables/Payables, Trial Balance — "Show my profit and loss this month"',
  'Nothing is saved or sent until you confirm.',
].join('\n');

const DRAFT_INVOICE = { label: 'Draft an invoice', message: 'Draft an invoice', mode: 'send' } as const;
const BUSINESS_SUMMARY = { label: 'Business summary', message: 'Give me a business summary', mode: 'send' } as const;

export const HELP_REPLIES: AssistantPart = {
  type: 'suggested_replies',
  replies: [
    DRAFT_INVOICE,
    { label: 'Who owes me money?', message: 'Who owes me money?', mode: 'send' },
    BUSINESS_SUMMARY,
    { label: 'Profit & Loss', message: 'Show my profit and loss this month', mode: 'send' },
    { label: 'GST summary', message: 'Show my GST summary', mode: 'send' },
  ],
};

export const QUOTE_REPLIES: AssistantPart = { type: 'suggested_replies', replies: [DRAFT_INVOICE, BUSINESS_SUMMARY] };

const VERB ='(?:create|make|draft|new|start|write|prepare|raise|send|do|add|need|want)';
const FILLER = '(?:(?:an?|the|my|new|another|one|me)\\s+)*';
const LEAD = '^(?:(?:please|can you|could you|i(?:\'d| would)? (?:like|want|need) to|help me|let\'?s)\\s+)*';

const QUOTE_INTENT = new RegExp(`${LEAD}(?:${VERB}\\s+${FILLER})?(?:quotes?|quotations?|estimates?)\\b`, 'i');
const INVOICE_INTENT = new RegExp(`${LEAD}(?:${VERB}\\s+${FILLER})?invoices?\\b`, 'i');
const HELP_INTENT = /^(?:(?:hi|hello|hey|hiya|yo|kia ora|g'?day|good (?:morning|afternoon|evening))(?:\s+(?:there|assistant))?|help(?:\s+me)?|what can you (?:do|help (?:me )?with)|what do you do|how (?:do|does) (?:this|it|you) work|start|get started)$/i;

function normalise(message: string): string {
  return message.trim().replace(/[.!?,\s]+$/u, '').replace(/\s+/g, ' ').slice(0, 300);
}

export function assistantIntentGuidance(message: string): AssistantPart[] | null {
  const text = normalise(message);
  if (!text) return null;
  if (HELP_INTENT.test(text)) return [{ type: 'text', text: HELP_GUIDANCE_TEXT }, HELP_REPLIES];
  if (QUOTE_INTENT.test(text)) {
    return [
      { type: 'text', text: QUOTE_GUIDANCE_TEXT },
      { type: 'link', href: '/quotes', label: 'Quotes' },
      QUOTE_REPLIES,
    ];
  }
  if (INVOICE_INTENT.test(text)) {
    return [
      { type: 'text', text: INVOICE_GUIDANCE_TEXT },
      { type: 'link', href: '/invoices/new', label: 'Open invoice form' },
      { type: 'link', href: '/invoices', label: 'Invoices' },
    ];
  }
  return null;
}
