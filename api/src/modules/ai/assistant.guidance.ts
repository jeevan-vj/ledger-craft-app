import type { AssistantPart } from '@ledgercraft/contracts';

/** Fixed, server-written replies for a greeting, a question about the assistant, and anything it could not place. */

export const ASSISTANT_CHOICES: AssistantPart = {
  type: 'suggested_replies',
  replies: [
    { label: 'Draft an invoice', message: 'Draft an invoice', mode: 'send' },
    { label: 'Draft a quote', message: 'Draft a quote', mode: 'send' },
    { label: 'Add an expense', message: 'Add an expense', mode: 'send' },
    { label: 'Record a payment', message: 'Record a payment', mode: 'send' },
    { label: 'Who owes me money?', message: 'Who owes me money?', mode: 'send' },
    { label: 'Business summary', message: 'Give me a business summary', mode: 'send' },
  ],
};

export const ASSISTANT_FALLBACK_PARTS: readonly AssistantPart[] = [
  { type: 'text', text: "I can't help with that one here. Tap something below, or tell me what you need in your own words." },
  // Clients without suggested replies still need somewhere to go.
  { type: 'link', href: '/invoices', label: 'Invoices' },
  ASSISTANT_CHOICES,
];

export const HELP_GUIDANCE_TEXT = [
  'Tap one to start, or just say it:',
  '- **Invoice or quote** — "Invoice Sarah for 2 hours at $95 plus GST, due Friday"',
  '- **Money in** — "Sarah paid", "Remind overdue customers"',
  '- **Money out** — "$45 fuel at BP yesterday"',
  '- **How you\'re doing** — "Who owes me money?", "Profit and loss this month"',
  'Nothing is saved or sent until you confirm.',
].join('\n');

const HELP_INTENT = /^(?:(?:hi|hello|hey|hiya|yo|kia ora|g'?day|good (?:morning|afternoon|evening))(?:\s+(?:there|assistant))?|help(?:\s+me)?|what can you (?:do|help (?:me )?with)|what do you do|how (?:do|does) (?:this|it|you) work|start|get started)$/i;

function normalise(message: string): string {
  return message.trim().replace(/[.!?,\s]+$/u, '').replace(/\s+/g, ' ').slice(0, 300);
}

export function assistantHelp(message: string): AssistantPart[] | null {
  return HELP_INTENT.test(normalise(message)) ? [{ type: 'text', text: HELP_GUIDANCE_TEXT }, ASSISTANT_CHOICES] : null;
}
