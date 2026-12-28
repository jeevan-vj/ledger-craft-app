import type { AssistantModelMessage } from './assistant.config';
import { neutraliseAssistantText } from './assistant.gemma';

export const ASSISTANT_HISTORY_TURNS = 8;
export const ASSISTANT_HISTORY_CHARS = 4_000;

export type AssistantHistoryRow = {
  id?: string;
  role: string;
  content: string;
  metadata: unknown;
};

export function assistantHistoryMessages(rows: readonly AssistantHistoryRow[]): AssistantModelMessage[] {
  const turns: AssistantModelMessage[][] = [];
  let current: AssistantModelMessage[] | null = null;
  for (const row of rows) {
    if (row.role === 'user') {
      current = [{ role: 'user', content: neutraliseAssistantText(row.content.trim()) }];
      turns.push(current);
      continue;
    }
    if (row.role !== 'assistant') continue;
    const call = callBehind(partsOf(row.metadata));
    const message: AssistantModelMessage = {
      role: 'assistant',
      content: neutraliseAssistantText(summarizeAssistant(row)),
      ...(call ? { toolCalls: [{ id: `past_${turns.length}`, name: call.name, arguments: neutraliseAssistantText(JSON.stringify(call.arguments)) }] } : {}),
    };
    if (current) current.push(message);
    else {
      current = [message];
      turns.push(current);
    }
  }
  const kept = turns.slice(-ASSISTANT_HISTORY_TURNS);
  while (kept.length > 1 && turnChars(kept) > ASSISTANT_HISTORY_CHARS) kept.shift();
  const flat = kept.flat().filter((message) => message.content.length > 0);
  while (flat.length > 0 && flat.reduce((sum, message) => sum + message.content.length, 0) > ASSISTANT_HISTORY_CHARS) {
    flat.shift();
  }
  return flat;
}

export function untrustedHistoryText(rows: readonly AssistantHistoryRow[]): string {
  const bits: string[] = [];
  for (const row of rows) {
    bits.push(row.content);
    for (const part of partsOf(row.metadata)) {
      if (Array.isArray(part.options)) {
        for (const option of part.options) {
          if (option && typeof option === 'object') {
            const record = option as { label?: unknown; subtitle?: unknown };
            if (typeof record.label === 'string') bits.push(record.label);
            if (typeof record.subtitle === 'string') bits.push(record.subtitle);
          }
        }
      }
      const card = part.card;
      if (card && typeof card === 'object') {
        for (const value of Object.values(card)) if (typeof value === 'string') bits.push(value);
      }
      const proposal = part.proposal;
      if (!proposal || typeof proposal !== 'object') continue;
      if (typeof proposal.customerName === 'string') bits.push(proposal.customerName);
      if (!Array.isArray(proposal.lines)) continue;
      for (const line of proposal.lines) {
        if (line && typeof line === 'object' && typeof (line as { description?: unknown }).description === 'string') {
          bits.push((line as { description: string }).description);
        }
      }
    }
  }
  return bits.join('\n');
}

const CARD_TOOLS: Record<string, string> = { expense: 'prepare_expense', payment: 'prepare_payment', reminder: 'prepare_reminder', invoice: 'find_invoices' };

/**
 * The tool call a past reply came from. Shown only its summary, the model copies the wording
 * and describes the next card instead of calling the tool that makes it.
 */
function callBehind(parts: ReturnType<typeof partsOf>): { name: string; arguments: Record<string, unknown> } | null {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const proposal = parts.find((part) => part.type === 'proposal')?.proposal;
  if (proposal) {
    const lines = (Array.isArray(proposal.lines) ? proposal.lines : []) as Array<Record<string, unknown>>;
    return {
      name: proposal.kind === 'quote' ? 'prepare_quote_proposal' : 'prepare_invoice_proposal',
      arguments: {
        customerQuery: text(proposal.customerName),
        lines: lines.map((line) => ({ description: text(line.description), quantity: text(line.quantity), rate: text(line.rate) })),
      },
    };
  }
  const card = parts.find((part) => part.type === 'card')?.card as Record<string, unknown> | undefined;
  const tool = card && CARD_TOOLS[String(card.kind)];
  if (card && tool) {
    return {
      name: tool,
      arguments: card.kind === 'expense'
        ? { description: text(card.description), vendor: text(card.vendorName), amount: text(card.amount), date: text(card.date) }
        : card.kind === 'invoice' ? { query: text(card.invoiceNumber) } : { invoiceNumber: text(card.invoiceNumber), amount: card.kind === 'payment' ? text(card.amount) : undefined },
    };
  }
  const picks = parts.find((part) => part.type === 'quick_picks');
  return picks ? { name: picks.field === 'itemId' ? 'search_catalogue' : 'search_customers', arguments: { query: '' } } : null;
}

function turnChars(turns: readonly AssistantModelMessage[][]): number {
  return turns.reduce((sum, turn) => sum + turn.reduce((inner, message) => inner + message.content.length, 0), 0);
}

function summarizeAssistant(row: AssistantHistoryRow): string {
  const bits: string[] = [];
  const content = row.content.trim();
  if (content) bits.push(content);
  for (const part of partsOf(row.metadata)) {
    if (part.type === 'quick_picks') bits.push(quickPickSummary(part));
    if (part.type === 'card') bits.push(cardSummary(part.card));
    if (part.type === 'proposal') bits.push(proposalSummary(part.proposal));
  }
  return bits.join(' ').replace(/\s+/g, ' ').trim();
}

function partsOf(metadata: unknown): Array<Record<string, unknown> & { type?: string; proposal?: Record<string, unknown> }> {
  if (!metadata || typeof metadata !== 'object') return [];
  const parts = (metadata as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return [];
  return parts.filter((part): part is Record<string, unknown> & { type?: string } => !!part && typeof part === 'object');
}

function quickPickSummary(part: Record<string, unknown>): string {
  const options = Array.isArray(part.options) ? part.options : [];
  const labels = options.flatMap((option) => {
    if (!option || typeof option !== 'object') return [];
    const record = option as { id?: unknown; label?: unknown };
    if (typeof record.label !== 'string' || typeof record.id !== 'string') return [];
    return [`${record.label} (${record.id})`];
  });
  const field = typeof part.field === 'string' ? part.field : 'choice';
  return labels.length ? `Quick pick ${field}: ${labels.join(', ')}` : '';
}

/** What the card was for, so "make it $50" still has something to refer to. Whether it was tapped is not known here. */
function cardSummary(card: unknown): string {
  if (!card || typeof card !== 'object') return '';
  const record = card as Record<string, unknown>;
  const field = (name: string) => (typeof record[name] === 'string' ? `${name} ${record[name]}` : '');
  const details = ['invoiceNumber', 'customerName', 'description', 'vendorName', 'amount', 'balanceDue', 'date'].map(field).filter(Boolean);
  return `Card ${typeof record.kind === 'string' ? record.kind : 'unknown'}${details.length ? `: ${details.join(', ')}` : ''}.`;
}

function proposalSummary(proposal: Record<string, unknown> | undefined): string {
  if (!proposal || typeof proposal.id !== 'string') return '';
  const lines = Array.isArray(proposal.lines) ? proposal.lines.flatMap((line) => {
    if (!line || typeof line !== 'object') return [];
    const record = line as { description?: unknown; quantity?: unknown; rate?: unknown };
    const description = typeof record.description === 'string' ? record.description : 'Item';
    const quantity = typeof record.quantity === 'string' ? record.quantity : '';
    const rate = typeof record.rate === 'string' ? record.rate : 'missing';
    return [`${description} qty ${quantity} rate ${rate}`];
  }) : [];
  const missing = Array.isArray(proposal.missing) ? proposal.missing.filter((item) => typeof item === 'string') : [];
  const customer = typeof proposal.customerName === 'string'
    ? proposal.customerName
    : typeof proposal.customerId === 'string' ? proposal.customerId : 'unset';
  return [
    `Pending proposal ${proposal.id}`,
    proposal.kind === 'quote' ? 'kind quote' : '',
    `status ${typeof proposal.status === 'string' ? proposal.status : 'needs_input'}`,
    `customer ${customer}`,
    `due ${typeof proposal.dueDate === 'string' ? proposal.dueDate : 'unset'}`,
    `taxInclusive ${proposal.taxInclusive === true || proposal.taxInclusive === false ? String(proposal.taxInclusive) : 'unset'}`,
    lines.length ? `lines ${lines.join('; ')}` : '',
    missing.length ? `missing ${missing.join(',')}` : '',
  ].filter(Boolean).join('. ');
}
