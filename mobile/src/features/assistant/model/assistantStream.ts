import {
  assistantStreamEventSchema,
  type AssistantPart,
  type AssistantStreamEvent,
  type AssistantTurnResponse,
} from '@ledgercraft/contracts';

export type AssistantLive = {
  parts: AssistantPart[];
  preview: string;
  status?: string;
};

const TOOL_STATUS: Record<string, string> = {
  search_customers: 'Looking up customers',
  search_catalogue: 'Checking your items',
  prepare_invoice_proposal: 'Drafting the invoice',
  prepare_quote_proposal: 'Drafting the quote',
  repeat_last_invoice: 'Finding the last invoice',
  prepare_expense: 'Preparing the expense',
  prepare_payment: 'Finding the invoice to pay',
  prepare_reminder: 'Writing the reminder',
  find_invoices: 'Finding your invoices',
  open_screen: 'Finding the right screen',
  get_business_summary: 'Adding up your numbers',
  get_financial_report: 'Building the report',
  list_outstanding: 'Checking who owes you',
};

export function applyAssistantStreamEvent(live: AssistantLive, event: AssistantStreamEvent): AssistantLive {
  if (event.type === 'tool.started') return { ...live, status: TOOL_STATUS[event.name] ?? 'Working on your request' };
  if (event.type === 'text.delta') return { ...live, preview: `${live.preview}${event.text}` };
  if (event.type === 'tool.result') return { ...live, parts: [...live.parts, ...event.parts].slice(0, 30) };
  if (event.type === 'turn.completed') return { parts: event.parts, preview: '' };
  return live;
}

export type AssistantStreamFailure = { code: string; message: string; conversationId?: string };

export function takeAssistantSseEvents(
  buffer: string,
  onEvent: (event: AssistantStreamEvent) => void,
  ended: boolean,
): { rest: string; response?: AssistantTurnResponse; failure?: AssistantStreamFailure; started?: { turnId: string; conversationId: string } } {
  const pieces = buffer.split(/\r?\n\r?\n/);
  const rest = ended ? '' : (pieces.pop() ?? '');
  const blocks = ended ? pieces.filter((piece) => piece.trim().length > 0) : pieces;
  let response: AssistantTurnResponse | undefined;
  let failure: AssistantStreamFailure | undefined;
  let started: { turnId: string; conversationId: string } | undefined;
  for (const block of blocks) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
    if (!data) continue;
    const event = assistantStreamEventSchema.parse(JSON.parse(data) as unknown);
    onEvent(event);
    if (event.type === 'turn.started' && event.turnId) started = { turnId: event.turnId, conversationId: event.conversationId };
    if (event.type === 'turn.completed') {
      response = { conversationId: event.conversationId, parts: event.parts, ...(event.turnId ? { turnId: event.turnId } : {}) };
    }
    if (event.type === 'turn.failed') {
      failure = { code: event.code, message: event.message, conversationId: event.conversationId };
    }
  }
  return { rest, response, failure, started };
}
