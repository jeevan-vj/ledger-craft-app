import type { AssistantProposal } from '@ledgercraft/contracts';
import type { AssistantToolCall } from './assistant.config';
import type { AssistantHistoryRow } from './assistant.history';
import { financialReportCommand, reportIntent } from './assistant.reports';

/**
 * Taps have one meaning, so they do not need a model. The messages the clients send for a tapped
 * chip or picker row map straight to a tool here, with the draft so far read from the stored cards.
 * Typed requests still go to the model, and `intentToolCalls` is the net under a model that did nothing.
 */

type Kind = 'invoice' | 'quote';
type Option = { id: string; label: string; subtitle?: string };
type DraftLine = { description: string; quantity: string; rate?: string; itemId?: string; itemQuery?: string };

export type DraftState = {
  kind: Kind;
  /** Started from "Draft an invoice", so nothing but taps has been said about the work yet. */
  guided: boolean;
  customer: { id?: string; name: string } | null;
  proposal: AssistantProposal | null;
  /** The newest proposal is in the reply right above the owner's message. */
  proposalIsLatest: boolean;
  customers: Option[];
  items: Option[];
};

const START_VERB = '(?:draft|create|make|start|new|write|raise|prepare|do|add)';
const START_INVOICE = new RegExp(`^(?:please\\s+)?(?:${START_VERB}\\s+(?:(?:an?|my|new|another)\\s+)*)?invoice(?:\\s+please)?$`, 'i');
const START_QUOTE = new RegExp(`^(?:please\\s+)?(?:${START_VERB}\\s+(?:(?:an?|my|new|another)\\s+)*)?(?:quote|quotation|estimate)s?(?:\\s+please)?$`, 'i');
const PICK_CUSTOMER = /^pick (?:an )?existing customer$/i;
const USE_CUSTOMER = /^use customer\s+(.+)$/i;
const USE_ITEM = /^use item\s+(.+)$/i;
const FOUND_CUSTOMER = /^Found customer \*\*(.+)\*\*\.$/;
const NEW_REQUEST = /^(?:please\s+)?(?:invoice|bill|charge|quote)\s+\S/i;

const DUE = /,?\s*\bdue\s+(.+?)\s*(?=,|$)/i;
const INCLUSIVE = /\s*,?\s*\b(?:incl(?:uding|\.)?\s+gst|gst\s+incl(?:usive)?)\b/i;
const EXCLUSIVE = /\s*,?\s*(?:\bplus\s+gst|\+\s*gst|\bexcl(?:uding|\.)?\s+gst)\b/i;
const RATE_REPLY = /(?:^|,\s*|\s)(?:at|@)\s*\$?\s*(\d+(?:\.\d+)?)(?:\s*(?:\/|per)\s*\w+)?/i;

export type FollowUp = { taxInclusive?: boolean; dueDate?: string; rate?: string };

export function cleanMessage(message: string): string {
  return message.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
}

/** "Plus GST", "Due in 7 days", "At $95" and combinations of them; null when anything else is said. */
export function followUpOf(text: string): FollowUp | null {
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

type StoredPart = Record<string, unknown> & { type?: string };

function partsOf(metadata: unknown): StoredPart[] {
  const parts = metadata && typeof metadata === 'object' ? (metadata as { parts?: unknown }).parts : undefined;
  return Array.isArray(parts) ? parts.filter((part): part is StoredPart => !!part && typeof part === 'object') : [];
}

function optionsOf(part: StoredPart): Option[] {
  if (!Array.isArray(part.options)) return [];
  return part.options.filter((option): option is Option => (
    !!option && typeof option === 'object' && typeof option.id === 'string' && typeof option.label === 'string'
  ));
}

/** The option a tapped row meant. Rows that share a name are sent as "Name (email)". */
function optionFor(options: readonly Option[], text: string): Option | null {
  const wanted = text.trim().toLocaleLowerCase();
  const full = options.filter((option) => option.subtitle && `${option.label} (${option.subtitle})`.toLocaleLowerCase() === wanted);
  if (full.length === 1) return full[0];
  const named = options.filter((option) => option.label.toLocaleLowerCase() === wanted);
  return named.length === 1 ? named[0] : null;
}

/** The customer row a "Use customer …" message stands for, told apart by its subtitle when two share a name. */
export function tappedCustomerId(message: string, rows: readonly AssistantHistoryRow[]): string | undefined {
  const picked = USE_CUSTOMER.exec(cleanMessage(message));
  return picked ? optionFor(draftState(rows).customers, picked[1].split(': ')[0])?.id : undefined;
}

/** Replays the stored turns into the draft they were building. */
export function draftState(rows: readonly AssistantHistoryRow[]): DraftState {
  const fresh = (kind: Kind, guided: boolean): DraftState => ({
    kind, guided, customer: null, proposal: null, proposalIsLatest: false, customers: [], items: [],
  });
  let state = fresh('invoice', false);
  for (const row of rows) {
    if (row.role === 'user') {
      const text = cleanMessage(row.content);
      state.proposalIsLatest = false;
      if (START_INVOICE.test(text)) state = fresh('invoice', true);
      else if (START_QUOTE.test(text)) state = fresh('quote', true);
      else if (NEW_REQUEST.test(text)) state = fresh(/^(?:please\s+)?quote/i.test(text) ? 'quote' : 'invoice', false);
      const pick = USE_CUSTOMER.exec(text);
      if (pick && !pick[1].includes(':')) {
        const option = optionFor(state.customers, pick[1]);
        state.customer = option ? { id: option.id, name: option.label } : { name: pick[1].trim() };
      }
      continue;
    }
    if (row.role !== 'assistant') continue;
    for (const part of partsOf(row.metadata)) {
      if (part.type === 'quick_picks' && part.field === 'customerId') state.customers = optionsOf(part);
      if (part.type === 'quick_picks' && part.field === 'itemId') state.items = optionsOf(part);
      if (part.type === 'text' && typeof part.text === 'string') {
        const found = FOUND_CUSTOMER.exec(part.text);
        if (found && !state.customer) state.customer = { name: found[1] };
      }
      if (part.type === 'proposal' && part.proposal && typeof part.proposal === 'object') {
        const proposal = part.proposal as AssistantProposal;
        state.proposal = proposal;
        state.proposalIsLatest = true;
        state.kind = proposal.kind;
        state.customer = proposal.customerId ? { id: proposal.customerId, name: proposal.customerName ?? '' } : state.customer;
      }
    }
  }
  return state;
}

function pendingLines(proposal: AssistantProposal): DraftLine[] {
  return proposal.lines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    ...(line.rate ? { rate: line.rate } : {}),
    // A line still waiting for a price is matched to the price list again.
    ...(line.itemId ? { itemId: line.itemId } : line.rate ? {} : { itemQuery: line.description.slice(0, 80) }),
  }));
}

function prepare(state: DraftState, patch: { lines: DraftLine[]; taxInclusive?: boolean; dueDate?: string; customer?: DraftState['customer'] }): AssistantToolCall[] {
  const customer = patch.customer ?? state.customer;
  const taxInclusive = patch.taxInclusive ?? state.proposal?.taxInclusive ?? undefined;
  const due = patch.dueDate ?? state.proposal?.dueDate ?? undefined;
  return [{
    id: 'tap-1',
    name: state.kind === 'quote' ? 'prepare_quote_proposal' : 'prepare_invoice_proposal',
    arguments: {
      ...(customer?.id ? { customerId: customer.id } : customer?.name ? { customerQuery: customer.name.slice(0, 80) } : {}),
      ...(taxInclusive === undefined ? {} : { taxInclusive }),
      ...(due ? { [state.kind === 'quote' ? 'validUntil' : 'dueDate']: due } : {}),
      ...(state.proposal?.notes ? { notes: state.proposal.notes } : {}),
      lines: patch.lines,
    },
  }];
}

const one = (name: string, args: Record<string, unknown> = {}): AssistantToolCall[] => [{ id: 'tap-1', name, arguments: args }];

const COMMANDS: ReadonlyArray<[RegExp, () => AssistantToolCall[]]> = [
  [START_INVOICE, () => one('search_customers', { query: '', purpose: 'invoice' })],
  [START_QUOTE, () => one('search_customers', { query: '', purpose: 'quote' })],
  [/^who owes me(?: money)?$/i, () => one('list_outstanding')],
  [/^(?:give me a )?business summary$/i, () => one('get_business_summary')],
  [/^(?:add|record|log) (?:an )?expense$/i, () => one('prepare_expense')],
  [/^record (?:a )?payment$/i, () => one('prepare_payment')],
  [/^send (?:a )?payment reminders?(?: for overdue invoices)?$/i, () => one('prepare_reminder')],
  [/^repeat (?:the|my) last invoice$/i, () => one('repeat_last_invoice')],
];
const SHOW_LIST = /^show my (draft|open|overdue|paid) invoices$/i;
const SHOW_INVOICE = /^show invoice (\S+)$/i;
const REMIND_INVOICE = /^send a payment reminder for (\S*\d\S*)$/i;
const PAY_INVOICE = /^record a payment(?: of \$(\d+(?:\.\d{1,2})?))? for (\S*\d\S*)(?: on (\d{4}-\d{2}-\d{2}))?$/i;
const REPEAT_FOR = /^repeat the last invoice for (.+)$/i;

/** The tool calls a tapped chip or row stands for, or null when the message needs the model. */
export function directToolCalls(message: string, rows: readonly AssistantHistoryRow[]): AssistantToolCall[] | null {
  const text = cleanMessage(message);
  for (const [pattern, calls] of COMMANDS) if (pattern.test(text)) return calls();
  const report = financialReportCommand(text);
  if (report) return one('get_financial_report', report);
  const list = SHOW_LIST.exec(text);
  if (list) return one('find_invoices', { status: list[1].toLowerCase() });
  const shown = SHOW_INVOICE.exec(text);
  if (shown) return one('find_invoices', { query: shown[1] });
  const remind = REMIND_INVOICE.exec(text);
  if (remind) return one('prepare_reminder', { invoiceNumber: remind[1] });
  const pay = PAY_INVOICE.exec(text);
  if (pay) return one('prepare_payment', { invoiceNumber: pay[2], ...(pay[1] ? { amount: pay[1] } : {}), ...(pay[3] ? { date: pay[3] } : {}) });
  const repeat = REPEAT_FOR.exec(text);
  if (repeat) return one('repeat_last_invoice', { customerQuery: repeat[1] });

  const state = draftState(rows);
  if (PICK_CUSTOMER.test(text)) return one('search_customers', { query: '', purpose: state.kind });
  const pending = state.proposal?.status === 'needs_input' ? state.proposal : null;

  const picked = USE_CUSTOMER.exec(text);
  if (picked) {
    // "Use customer Sarah: 3 hours at $100" also says the work, so the model reads it.
    if (picked[1].includes(': ')) return null;
    const option = optionFor(state.customers, picked[1]);
    const customer = option ? { id: option.id, name: option.label } : { name: picked[1].trim() };
    if (pending) return prepare(state, { customer, lines: pendingLines(pending) });
    if (!state.guided) return null;
    return [
      { id: 'tap-1', name: 'search_customers', arguments: { query: customer.name.slice(0, 80), ...(customer.id ? { customerId: customer.id } : {}), purpose: state.kind } },
      { id: 'tap-2', name: 'search_catalogue', arguments: { query: '', purpose: state.kind } },
    ];
  }

  const item = USE_ITEM.exec(text);
  if (item) {
    const option = optionFor(state.items, item[1]);
    if (!option || (!pending && !state.customer)) return null;
    const line: DraftLine = { description: option.label, quantity: '1', itemId: option.id };
    if (!pending) return prepare(state, { lines: [line] });
    const lines = pendingLines(pending);
    const waiting = pending.lines.findIndex((row) => row.missing.length > 0 && !row.itemId);
    if (waiting < 0) return prepare(state, { lines: [...lines, line] });
    return prepare(state, { lines: lines.map((row, index) => (index === waiting ? { ...line, quantity: row.quantity } : row)) });
  }

  const followUp = followUpOf(text);
  const draft = pending ?? (state.proposalIsLatest ? state.proposal : null);
  if (!followUp || !draft) return null;
  const lines = pendingLines(draft);
  if (followUp.rate) {
    const waiting = draft.lines.findIndex((row) => row.rate === null);
    const index = waiting >= 0 ? waiting : lines.length === 1 ? 0 : -1;
    if (index < 0) return null;
    const { itemQuery: _matched, ...line } = lines[index];
    lines[index] = { ...line, rate: followUp.rate };
  }
  return prepare(state, { lines, taxInclusive: followUp.taxInclusive, dueDate: followUp.dueDate });
}

const EXPENSE_WORD = /\bexpenses?\b/i;
const RECORD_VERB = /\b(add|record|log|track|create|new)\b/i;
const DOCUMENT_INTENT = /\b(invoices?|quotes?|estimates?|bills?)\b/i;
const EXPENSE_ASIDE = /\b(?:expenses?\s+(?:inc\.?|incorporated|ltd\.?|llc|limited|co\.?|company|pty)|expenses?\s+incurred|incurred\s+expenses?|reimbursable\s+expenses?)\b/i;
/** A stated amount: "$45", "45.00", "NZD 45". */
const AMOUNT = /(?:\$|\bnzd\s*)\s*\d|\b\d+(?:\.\d{1,2})?\b/i;
/** Asking for a report or figures about expenses, not recording one. */
const REPORT_NOUN = /\b(?:reports?|summary|summaries|p\s*&\s*l|profit|loss|income|revenue|statements?|breakdown|totals?|overview|cash\s*flow|gst)\b/i;
const VIEW_INTENT = /\b(?:what(?:'s| is| are| were| was)?|how much|how many|show|view|see|list|display|compare|give me|tell me|spent|spending|so far|(?:this|last|previous) (?:month|quarter|year|week)|financial year)\b/i;

export function isExpenseRequest(message: string): boolean {
  if (DOCUMENT_INTENT.test(message) || !EXPENSE_WORD.test(message)) return false;
  const recording = RECORD_VERB.test(message);
  // "Add a $45 fuel expense" is always a creation request, whatever else it says.
  if (recording && AMOUNT.test(message)) return true;
  // "Expense report", "Show my income and expenses", "What are my expenses this month?"
  if (REPORT_NOUN.test(message)) return false;
  if (recording) return true;
  if (VIEW_INTENT.test(message)) return false;
  return !EXPENSE_ASIDE.test(message);
}

const SPENT = /^(?:i|we)(?:'ve| have)?\s+(?:just\s+)?(?:spent|paid|bought)\s+(.+)$/i;
const MONEY = /(?:nzd\s*|\$\s*)?(\d[\d,]*(?:\.\d{1,2})?)(?:\s*(?:nzd|dollars?|bucks))?/i;
const WHEN = /\b(today|yesterday|(?:last|on)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;

const DATED = /\b(?:(?:\d{1,2}|an?|one|two|three|four|six) (?:day|week|fortnight|month)s? ago|last week|today|yesterday|(?:last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/gi;

/**
 * The model sometimes leaves out a date the owner gave, and the card would then say today.
 * With one expense or payment and one date in the message, there is no doubt what it belongs to.
 */
export function withStatedDate(calls: AssistantToolCall[], message: string): AssistantToolCall[] {
  const dated = (call: AssistantToolCall) => call.name === 'prepare_expense' || call.name === 'prepare_payment';
  const dates = message.match(DATED) ?? [];
  if (dates.length !== 1 || calls.filter(dated).length !== 1) return calls;
  return calls.map((call) => {
    const args = (call.arguments ?? {}) as Record<string, unknown>;
    return dated(call) && typeof args === 'object' && !args.date ? { ...call, arguments: { ...args, date: dates[0] } } : call;
  });
}

/** "Add a $45 fuel expense" and "I spent $45 on fuel at BP yesterday", with nothing guessed. */
function expenseCall(text: string): AssistantToolCall[] {
  let rest = text.replace(/^(?:please\s+)?(?:add|record|log|track|create|new)\s+/i, '').replace(SPENT, '$1');
  const amount = MONEY.exec(rest);
  if (amount) rest = rest.replace(amount[0], ' ');
  const when = WHEN.exec(rest);
  if (when) rest = rest.replace(when[0], ' ');
  const vendor = /\s(?:at|from)\s+(.+)$/i.exec(rest);
  if (vendor) rest = rest.replace(vendor[0], ' ');
  const words = rest.replace(/\bexpenses?\b/gi, ' ').replace(/^(?:\s*\b(?:an?|the|my|for|on|of|new)\b)+/i, ' ').replace(/[,\s]+/g, ' ').trim();
  return one('prepare_expense', {
    ...(words ? { description: words[0].toUpperCase() + words.slice(1) } : {}),
    ...(amount ? { amount: amount[1].replace(/,/g, '') } : {}),
    ...(when ? { date: when[1].replace(/^on\s+/i, '') } : {}),
    ...(vendor ? { vendor: vendor[1].replace(/[,\s]+/g, ' ').trim() } : {}),
  });
}

/** Clear everyday requests, read without a model. Used when the model answered with no tool. */
export function intentToolCalls(message: string): AssistantToolCall[] | null {
  const text = cleanMessage(message);
  if (isExpenseRequest(text) || (SPENT.test(text) && AMOUNT.test(text))) return expenseCall(text);
  const report = reportIntent(text);
  if (report) return one('get_financial_report', report);
  const again = /^(?:(?:same|invoice)\s+(?:as last time|again)|(?:please\s+)?invoice\s+(.+?)\s+(?:again|(?:the )?same as last (?:time|month|week)))$/i.exec(text)
    ?? /^same as last (?:time|month|week)(?:\s+for\s+(.+))?$/i.exec(text);
  if (again) return one('repeat_last_invoice', again[1] ? { customerQuery: again[1] } : {});
  const paid = /^(.+?)\s+(?:has\s+|have\s+)?(?:just\s+)?paid(?:\s+me)?(?:\s+\$?(\d[\d,]*(?:\.\d{1,2})?))?(?:\s+(.+))?$/i.exec(text);
  if (paid && !/^(?:who|what|which|when|has|have|is|did|i|we|show|list|how)\b/i.test(paid[1])) {
    const invoice = /\b(?:inv\S*\d+|#\d+)\b/i.exec(paid[0]);
    return one('prepare_payment', {
      ...(invoice ? { invoiceNumber: invoice[0] } : { customerQuery: paid[1] }),
      ...(paid[2] ? { amount: paid[2].replace(/,/g, '') } : {}),
      ...(paid[3] && WHEN.test(paid[3]) ? { date: WHEN.exec(paid[3])![1].replace(/^on\s+/i, '') } : {}),
    });
  }
  const remind = /^(?:please\s+)?(?:remind|chase(?: up)?|follow up with|nudge)\s+(.+?)(?:\s+(?:about|to pay|for)\b.*)?$/i.exec(text);
  if (remind) {
    const everyone = /^(?:everyone|everybody|all|them|overdue|(?:my |the )?(?:overdue )?(?:customers|clients|invoices))\b/i.test(remind[1]);
    return one('prepare_reminder', everyone ? {} : { customerQuery: remind[1] });
  }
  const drafts = /^(?:send|show|open|finish|review)\s+(?:my|the|all)?\s*(draft|overdue|unpaid)s?(?:\s+invoices?)?$/i.exec(text);
  if (drafts) return one('find_invoices', { status: drafts[1].toLowerCase() === 'unpaid' ? 'open' : drafts[1].toLowerCase() });
  const document = /^(?:(?:please|can you|could you|help me|let'?s|i(?:'d| would)? (?:like|want|need)(?: to)?)\s+)*(?:(?:create|make|draft|new|start|write|prepare|raise|send|do|add|need|want)\s+(?:(?:an?|the|my|new|another|one|me)\s+)*)?(invoice|quote|quotation|estimate)s?\b/i.exec(text);
  if (document) return one('search_customers', { query: '', purpose: document[1].toLowerCase() === 'invoice' ? 'invoice' : 'quote' });
  return null;
}
