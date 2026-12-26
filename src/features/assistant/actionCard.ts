import type { AssistantCardOf, SaveAssistantExpenseRequest } from '@ledgercraft/contracts';
import { realCalendarDay } from './assistantDraft';

const AMOUNT = /^\d+(\.\d{1,2})?$/;

export function amountValue(value: string): string | null {
  const text = value.replace(/[$,\s]/g, '');
  return AMOUNT.test(text) && Number(text) > 0 ? text : null;
}

export type ExpenseForm = {
  description: string;
  amount: string;
  date: string;
  vendorName: string;
  categoryId: string | null;
  gst: 'included' | 'none' | null;
};

export function expenseFormOf(card: AssistantCardOf<'expense'>): ExpenseForm {
  return {
    description: card.description ?? '',
    amount: card.amount ?? '',
    date: card.date,
    vendorName: card.vendorName ?? '',
    categoryId: card.categoryId,
    gst: card.gst,
  };
}

/** What still has to be filled in, in the order the card asks for it. */
export function expenseMissing(form: ExpenseForm): string | null {
  if (!amountValue(form.amount)) return 'Enter how much you paid';
  if (!form.description.trim()) return 'Say what it was for';
  if (!realCalendarDay(form.date)) return 'Enter a real date';
  if (!form.gst) return 'Choose whether the price included GST';
  return null;
}

export function expenseRequest(form: ExpenseForm): SaveAssistantExpenseRequest | null {
  const amount = amountValue(form.amount);
  if (expenseMissing(form) || !amount || !form.gst) return null;
  return {
    description: form.description.trim(),
    amount,
    date: form.date,
    vendorName: form.vendorName.trim() || null,
    categoryId: form.categoryId,
    gst: form.gst,
  };
}

export const PAYMENT_METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cash', label: 'Cash' },
  { value: 'credit_card', label: 'Card' },
  { value: 'online', label: 'Online' },
] as const;
export type PaymentMethod = typeof PAYMENT_METHODS[number]['value'];

export function paymentProblem(card: AssistantCardOf<'payment'>, amount: string, date: string): string | null {
  const value = amountValue(amount);
  if (!value) return 'Enter the amount paid';
  if (Number(value) > Number(card.balanceDue)) return `That is more than the ${card.balanceDue} ${card.currency} owing`;
  if (!realCalendarDay(date)) return 'Enter a real date';
  return null;
}

export type CardKind = 'invoice' | 'quote' | 'expense' | 'payment' | 'reminder';

/** What an owner usually does next, offered once a card is finished. Each one is a tap. */
export function repliesAfter(kind: CardKind): { label: string; message: string; mode: 'send' }[] {
  const send = (label: string, message = label) => ({ label, message, mode: 'send' as const });
  if (kind === 'expense') return [send('Add another expense', 'Add an expense'), send('Business summary', 'Give me a business summary')];
  if (kind === 'payment') return [send('Record another payment', 'Record a payment'), send('Who owes me money?')];
  if (kind === 'reminder') return [send('Who owes me money?'), send('Record a payment')];
  if (kind === 'quote') return [send('Draft another quote', 'Draft a quote'), send('Draft an invoice')];
  return [send('Draft another invoice', 'Draft an invoice'), send('Who owes me money?')];
}
