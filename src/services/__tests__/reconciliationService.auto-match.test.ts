import type { BankTransactionSuggestion } from '@ledgercraft/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bankReconciliationApi } from '@/features/reconciliation/api/bankReconciliationApi';
import type { BankTransaction } from '@/types/bankTransaction';
import type { ReconciliationSession } from '@/types/reconciliation';
import { reconciliationService } from '../reconciliationService';

const suggestion = (id: string, type: BankTransactionSuggestion['type'], amount = '50.00'): BankTransactionSuggestion => ({
  id, type, amount, date: '2026-12-23', description: id, reference: null, counterparty: null, score: 100, reasons: ['Exact amount match'], matchingRuleId: null, targetAccountId: null, contactId: null,
});

beforeEach(() => {
  vi.stubEnv('VITE_BANK_API', 'true');
  vi.stubEnv('VITE_RECONCILIATION_API', 'true');
  vi.spyOn(reconciliationService, 'getSession').mockResolvedValue({ id: 'session', bankAccountId: 'bank', statementStartDate: '2026-12-01', statementEndDate: '2026-12-31' } as ReconciliationSession);
  vi.spyOn(reconciliationService, 'getBankTransactions').mockResolvedValue(['a', 'b', 'c', 'd'].map((id) => ({ id, amount: 50, transactionDate: '2026-12-23', description: id, isReconciled: false })) as BankTransaction[]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('proposes only full recorded settlements, once each, and confirms them with their own type', async () => {
  vi.spyOn(bankReconciliationApi, 'suggestionsBatch').mockResolvedValue(new Map([
    ['a', { transactionId: 'a', suggestions: [suggestion('invoice-1', 'invoice'), suggestion('payment-1', 'payment')] }],
    ['b', { transactionId: 'b', suggestions: [suggestion('payment-1', 'payment'), suggestion('payment-2', 'payment')] }],
    ['c', { transactionId: 'c', suggestions: [suggestion('invoice-1', 'invoice'), suggestion('expense-near', 'expense', '50.10')] }],
    ['d', { transactionId: 'd', suggestions: [suggestion('bill-payment-1', 'bill_payment')] }],
  ]));
  const matches = await reconciliationService.autoMatch('session');
  expect(matches.map((match) => [match.bankTransaction.id, match.bookItem.type, match.bookItem.id])).toEqual([
    ['a', 'payment', 'payment-1'], ['b', 'payment', 'payment-2'], ['d', 'bill_payment', 'bill-payment-1'],
  ]);

  const fetcher = vi.fn(async (_path: string, _init?: RequestInit) => new Response(JSON.stringify({ matches: [] }), { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  await reconciliationService.confirmMatches('session', matches);
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body)) as { matches: Array<{ bookItemType: string; status: string }> };
  expect(body.matches.map((match) => [match.bookItemType, match.status])).toEqual([['payment', 'confirmed'], ['payment', 'confirmed'], ['bill_payment', 'confirmed']]);
});
