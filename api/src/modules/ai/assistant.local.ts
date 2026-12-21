import type { InvoiceMailer } from '../invoices/mailer';
import type { AssistantModel, AssistantModelMessage, AssistantRuntime, AssistantToolCall } from './assistant.config';

/**
 * Local development harness only. A scripted model reads simple invoice prompts
 * into the real assistant tools, so the chat can be exercised without a paid
 * model. Production refuses both pieces.
 */

type LocalEnv = Partial<Record<'NODE_ENV' | 'APP_ENV' | 'ASSISTANT_LOCAL_MODEL' | 'INVOICE_MAILER', string>>;

const INVOICE = /^(?:please\s+)?(?:invoice|bill|charge)\s+(.+?)\s+for\s+(.+)$/i;
const USE_CUSTOMER = /^use customer\s+([^:]+?)\s*(?::\s*(.+))?$/i;
const SUMMARY = /\b(?:overdue|summary|revenue|how(?:'s| is) (?:the )?business|business (?:doing|overview))\b/i;
const DUE = /,?\s*\bdue\s+(.+?)\s*(?=,|$)/i;
const INCLUSIVE = /\s*,?\s*\b(?:incl(?:uding|\.)?\s+gst|gst\s+incl(?:usive)?)\b/i;
const EXCLUSIVE = /\s*,?\s*\b(?:plus\s+gst|\+\s*gst|excl(?:uding|\.)?\s+gst)\b/i;
const LINE = /^(?:(\d+(?:\.\d+)?)\s*(hours?|hrs?|h)?\s+(?:of\s+)?)?(.*?)(?:(?:\s+|\b)(?:at|@)\s*\$?(\d+(?:\.\d+)?)(?:\s*(?:\/|per)\s*\w+)?)?$/i;

function title(text: string): string {
  const trimmed = text.trim();
  return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : trimmed;
}

function scriptedLine(segment: string) {
  const compact = segment.trim().replace(/^(?:a|an|the|one)\s+/i, '').replace(/^(\d+(?:\.\d+)?)(h|hrs?)\b/i, '$1 $2');
  const match = LINE.exec(compact);
  if (!match) return null;
  const [, quantity, unit, rawDescription, rate] = match;
  const description = title((rawDescription ?? '').replace(/^(?:new|a|an)\s+/i, '')) || (unit ? 'Labour' : '');
  if (!description) return null;
  return { description, quantity: quantity ?? '1', itemQuery: description, ...(rate ? { rate } : {}) };
}

type ScriptedLine = { description: string; quantity: string; itemQuery?: string; itemId?: string; rate?: string };
type PendingProposal = {
  customer: string | null;
  dueDate: string | null;
  taxInclusive: boolean | null;
  lines: Array<{ description: string; quantity: string; rate: string | null }>;
};
type FollowUp = { taxInclusive?: boolean; dueDate?: string; rate?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PENDING = /Pending proposal \S+\. status (\w+)\. customer (.+?)\. due (\S+)\. taxInclusive (\w+)\.(?: lines (.+?))?(?:\. missing \S+)?$/;
const PENDING_LINE = /^(.*) qty (\S*) rate (\S+)$/;
const FOUND_CUSTOMER = /Found customer \*\*(.+?)\*\*/;
const BARE_INVOICE = /^(?:please\s+)?(?:(?:draft|create|make|start|new|write|raise)\s+(?:(?:an?|new|another)\s+)*)?invoice(?:\s+please)?$|^pick (?:an )?existing customer$/i;
const INVOICE_CUSTOMER = /^(?:please\s+)?(?:invoice|bill|charge)\s+(.+)$/i;
const USE_ITEM = /^use item\s+(.+)$/i;
const FOR_WORK = /^for\s+(.+)$/i;
const RATE_REPLY = /(?:^|,\s*|\s)(?:at|@)\s*\$?\s*(\d+(?:\.\d+)?)(?:\s*(?:\/|per)\s*\w+)?/i;
const ITEM_STEP = /Quick pick itemId:|What are you invoicing for\?/;

function lastPendingProposal(history: readonly AssistantModelMessage[]): PendingProposal | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.role === 'user' && BARE_INVOICE.test(cleanText(message.content))) return null;
    if (message.role !== 'assistant') continue;
    const match = PENDING.exec(message.content);
    if (!match) continue;
    const [, status, customer, due, taxInclusive, lines] = match;
    if (status !== 'needs_input') return null;
    return {
      customer: customer === 'unset' || UUID.test(customer) ? null : customer,
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null,
      taxInclusive: taxInclusive === 'true' ? true : taxInclusive === 'false' ? false : null,
      lines: (lines ?? '').split('; ').flatMap((segment) => {
        const line = PENDING_LINE.exec(segment.trim());
        if (!line) return [];
        return [{ description: line[1], quantity: /^\d+(\.\d+)?$/.test(line[2]) ? line[2] : '1', rate: line[3] === 'missing' ? null : line[3] }];
      }),
    };
  }
  return null;
}

/** The customer this invoice is for, from the newest message back to the start of the current invoice. */
function customerFromHistory(history: readonly AssistantModelMessage[]): string | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    const text = cleanText(message.content);
    if (message.role === 'assistant') {
      const pending = PENDING.exec(message.content);
      if (pending && pending[2] !== 'unset' && !UUID.test(pending[2])) return pending[2];
      const found = FOUND_CUSTOMER.exec(message.content);
      if (found) return found[1];
      continue;
    }
    if (message.role !== 'user') continue;
    if (BARE_INVOICE.test(text)) return null;
    const pick = USE_CUSTOMER.exec(text);
    if (pick) return pick[1].trim();
    const invoice = INVOICE.exec(text) ?? INVOICE_CUSTOMER.exec(text);
    if (invoice) return invoice[1].trim();
  }
  return null;
}

/** The id behind a tapped item label, from the newest item picker in the history. */
function itemIdFromHistory(history: readonly AssistantModelMessage[], label: string): string | null {
  const wanted = label.trim().toLowerCase();
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.role !== 'assistant') continue;
    const list = /Quick pick itemId: (.+?)(?= Quick pick | Pending proposal |$)/.exec(message.content);
    if (!list) continue;
    for (const option of list[1].matchAll(/(.+?) \(([0-9a-f-]{36})\)(?:, |$)/gi)) {
      if (option[1].trim().toLowerCase() === wanted && UUID.test(option[2])) return option[2];
    }
  }
  return null;
}

/** "Plus GST", "Due in 7 days", "At $95" and combinations of them; null for anything else. */
function followUpOf(text: string): FollowUp | null {
  let rest = text;
  const found: FollowUp = {};
  const due = DUE.exec(rest);
  if (due) {
    found.dueDate = due[1].trim();
    rest = rest.replace(due[0], ' ');
  }
  if (INCLUSIVE.test(rest)) found.taxInclusive = true;
  else if (EXCLUSIVE.test(rest)) found.taxInclusive = false;
  rest = rest.replace(INCLUSIVE, ' ').replace(EXCLUSIVE, ' ');
  const rate = RATE_REPLY.exec(rest);
  if (rate) {
    found.rate = rate[1];
    rest = rest.replace(rate[0], ' ');
  }
  if (rest.replace(/[,\s]+/g, '').length > 0 || Object.keys(found).length === 0) return null;
  return found;
}

function cleanText(message: string): string {
  return message.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
}

function prepareCall(input: {
  customer: string | null;
  lines: ScriptedLine[];
  taxInclusive?: boolean | null;
  dueDate?: string | null;
}): AssistantToolCall {
  return {
    id: 'local-1',
    name: 'prepare_invoice_proposal',
    arguments: {
      ...(input.customer ? { customerQuery: input.customer } : {}),
      ...(input.taxInclusive === true || input.taxInclusive === false ? { taxInclusive: input.taxInclusive } : {}),
      ...(input.dueDate ? { dueDate: input.dueDate } : {}),
      lines: input.lines,
    },
  };
}

function itemLine(history: readonly AssistantModelMessage[], description: string, quantity: string, rate?: string | null): ScriptedLine {
  const itemId = itemIdFromHistory(history, description);
  return { description, quantity, ...(itemId ? { itemId } : { itemQuery: description }), ...(rate ? { rate } : {}) };
}

/** Carries the pending proposal forward with the one detail the owner just tapped or typed. */
function continuePending(history: readonly AssistantModelMessage[], pending: PendingProposal, followUp: FollowUp): AssistantToolCall[] {
  const rateIndex = followUp.rate ? Math.max(0, pending.lines.findIndex((line) => line.rate === null)) : -1;
  const lines = pending.lines.map((line, index) => itemLine(history, line.description, line.quantity, index === rateIndex ? followUp.rate : line.rate));
  if (lines.length === 0) return [];
  return [prepareCall({
    customer: pending.customer ?? customerFromHistory(history),
    lines,
    taxInclusive: followUp.taxInclusive ?? pending.taxInclusive,
    dueDate: followUp.dueDate ?? pending.dueDate,
  })];
}

/** The tool calls a simple prompt maps to, reading earlier turns for guided follow-ups. Exported for tests. */
export function scriptedToolCalls(message: string, history: readonly AssistantModelMessage[] = []): AssistantToolCall[] {
  const text = cleanText(message);
  if (/\b(?:who owes|outstanding|owing|unpaid)\b/i.test(text)) {
    return [{ id: 'local-1', name: 'list_outstanding', arguments: {} }];
  }
  if (SUMMARY.test(text)) {
    return [{ id: 'local-1', name: 'get_business_summary', arguments: {} }];
  }
  if (BARE_INVOICE.test(text)) return [{ id: 'local-1', name: 'search_customers', arguments: { query: '' } }];
  const pick = USE_CUSTOMER.exec(text);
  if (pick) {
    const customer = pick[1].trim();
    const search: AssistantToolCall = { id: 'local-1', name: 'search_customers', arguments: { query: customer } };
    if (pick[2]) return [search, ...invoiceCalls(customer, pick[2]).slice(1)];
    const pending = lastPendingProposal(history);
    if (pending && !pending.customer && pending.lines.length) {
      return [search, ...continuePending(history, { ...pending, customer }, {})];
    }
    return [search, { id: 'local-2', name: 'search_catalogue', arguments: { query: '' } }];
  }
  const invoice = INVOICE.exec(text);
  if (invoice) return invoiceCalls(invoice[1].trim(), invoice[2]);
  const item = USE_ITEM.exec(text);
  if (item) {
    const pending = lastPendingProposal(history);
    return [prepareCall({
      customer: pending?.customer ?? customerFromHistory(history),
      lines: [itemLine(history, item[1].trim(), '1')],
      taxInclusive: pending?.taxInclusive,
      dueDate: pending?.dueDate,
    })];
  }
  const followUp = followUpOf(text);
  if (followUp) {
    const pending = lastPendingProposal(history);
    return pending ? continuePending(history, pending, followUp) : [];
  }
  const lastReply = [...history].reverse().find((entry) => entry.role === 'assistant');
  if (lastReply && ITEM_STEP.test(lastReply.content)) {
    const customer = customerFromHistory(history);
    const work = FOR_WORK.exec(text)?.[1] ?? text;
    if (customer) return invoiceCalls(customer, work).slice(1);
  }
  const named = INVOICE_CUSTOMER.exec(text);
  if (named) return [{ id: 'local-1', name: 'search_customers', arguments: { query: named[1].trim() } }];
  return [];
}

function invoiceCalls(customer: string, details: string): AssistantToolCall[] {
  let rest = details;
  const due = DUE.exec(rest);
  if (due) rest = rest.replace(due[0], '');
  const taxInclusive = INCLUSIVE.test(rest) ? true : EXCLUSIVE.test(rest) ? false : undefined;
  rest = rest.replace(INCLUSIVE, '').replace(EXCLUSIVE, '');
  const lines = rest.split(/\s*(?:,|\band\b|\bplus\b)\s*/i).map(scriptedLine).filter((line) => line !== null);
  if (lines.length === 0) return [];
  return [
    { id: 'local-1', name: 'search_customers', arguments: { query: customer } },
    {
      id: 'local-2',
      name: 'prepare_invoice_proposal',
      arguments: {
        customerQuery: customer,
        ...(taxInclusive === undefined ? {} : { taxInclusive }),
        ...(due ? { dueDate: due[1].trim() } : {}),
        lines,
      },
    },
  ];
}

export function createScriptedAssistantModel(): AssistantModel {
  return {
    async complete({ messages }) {
      const last = messages.at(-1);
      if (!last || last.role !== 'user') return { toolCalls: [], inputTokens: 0, outputTokens: 0 };
      const history = messages.slice(0, -1).filter((message) => message.role === 'user' || message.role === 'assistant');
      return { toolCalls: scriptedToolCalls(last.content, history), inputTokens: 0, outputTokens: 0 };
    },
  };
}

function createDevOutboxMailer(): InvoiceMailer {
  const log = (kind: string) => async (mail: { invoiceNumber: string; to: string[] }) => {
    console.info(JSON.stringify({ msg: 'dev_outbox', kind, invoiceNumber: mail.invoiceNumber, recipients: mail.to.length }));
  };
  return { availability: 'available', sendInvoice: log('invoice'), sendReminder: log('reminder'), sendQuote: log('quote'), sendStatement: log('statement') };
}

export function localDevRuntime(env: LocalEnv = process.env): { assistant?: AssistantRuntime; invoiceMailer?: InvoiceMailer } {
  const wantsModel = env.ASSISTANT_LOCAL_MODEL === 'scripted';
  const wantsOutbox = env.INVOICE_MAILER === 'dev-outbox';
  if (!wantsModel && !wantsOutbox) return {};
  if (env.NODE_ENV === 'production' || env.APP_ENV === 'production') {
    throw new Error('The scripted assistant and dev outbox are for local development only; refusing them in production.');
  }
  return {
    ...(wantsModel ? { assistant: { model: createScriptedAssistantModel() } } : {}),
    ...(wantsOutbox ? { invoiceMailer: createDevOutboxMailer() } : {}),
  };
}
