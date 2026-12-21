import type { InvoiceMailer } from '../invoices/mailer';
import type { AssistantModel, AssistantRuntime, AssistantToolCall } from './assistant.config';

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

/** The tool calls a simple prompt maps to. Exported for tests. */
export function scriptedToolCalls(message: string): AssistantToolCall[] {
  const text = message.trim().replace(/[.!?]+$/, '');
  if (/\b(?:who owes|outstanding|owing|unpaid)\b/i.test(text)) {
    return [{ id: 'local-1', name: 'list_outstanding', arguments: {} }];
  }
  if (SUMMARY.test(text)) {
    return [{ id: 'local-1', name: 'get_business_summary', arguments: {} }];
  }
  const pick = USE_CUSTOMER.exec(text);
  if (pick) {
    const customer = pick[1].trim();
    const search: AssistantToolCall = { id: 'local-1', name: 'search_customers', arguments: { query: customer } };
    return pick[2] ? [search, ...invoiceCalls(customer, pick[2]).slice(1)] : [search];
  }
  const invoice = INVOICE.exec(text);
  if (!invoice) return [];
  return invoiceCalls(invoice[1].trim(), invoice[2]);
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
      return { toolCalls: scriptedToolCalls(last.content), inputTokens: 0, outputTokens: 0 };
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
