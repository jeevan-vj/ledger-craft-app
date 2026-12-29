import { describe, expect, it } from 'vitest';
import type { BankTransactionDto } from '@ledgercraft/contracts';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { getDatabaseUrl } from '../../env';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import { createLoggingInvoiceMailer } from '../invoices/mailer';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

describe('reconciling imported statement lines against settlements booked to another bank ledger', () => {
  it('keeps each bank ledger clean and suggests the recorded payment and bill payment', async () => withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true, invoiceMailer: { ...createLoggingInvoiceMailer(), availability: 'available' } });
      const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Smoke accountant', email: `${crypto.randomUUID()}@example.test`, password: 'Local-password123' }) });
      expect(signup.status).toBe(200);
      const cookie = signup.headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
      const request = async <T = { id: string; payments?: Array<{ id: string }>; suggestions?: unknown[] }>(path: string, method: string, body?: unknown, expected = 200) => {
        const response = await app.request(path, { method, headers: { ...headers, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
        const value = await response.json();
        expect(response.status, `${method} ${path}: ${JSON.stringify(value)}`).toBe(expected);
        return value as T;
      };
      await request('/api/business-profile', 'PUT', { name: 'SMOKE Test Co', country: 'NZ', email: 'owner@example.test' });
      const customer = await request('/api/customers', 'POST', { name: 'SMOKE Customer', email: 'buyer@example.test' }, 201);
      const invoice = await request('/api/invoices', 'POST', { customerId: customer.id, date: '2026-12-23', dueDate: '2026-12-30', currency: 'NZD', taxInclusive: false, taxRate: '0', items: [{ description: 'Work', quantity: '1', rate: '114.99' }] }, 201);
      await request(`/api/invoices/${invoice.id}/send`, 'POST', {});
      const pay1 = await request('/api/payments', 'POST', { invoiceId: invoice.id, paymentMethod: 'bank_transfer', amount: '50.00', paymentDate: '2026-12-23', referenceNumber: 'SMOKE-P1' }, 201);
      const expense = await request('/api/expenses', 'POST', { description: 'SMOKE Hardware NZ', vendorName: 'SMOKE Hardware NZ', amount: '100.00', expenseDate: '2026-12-23', currency: 'NZD', paymentMethod: 'card', status: 'approved' }, 201);
      const bank = await request('/api/bank-accounts', 'POST', { accountName: 'SMOKE Test Bank', accountNumber: crypto.randomUUID(), bankName: 'SMOKE Bank', accountType: 'business', currency: 'NZD', openingBalance: '0.00' }, 201);
      const vendor = await request('/api/vendors', 'POST', { name: 'SMOKE Vendor Supplies Ltd' }, 201);
      const cost = await request('/api/accounts', 'POST', { name: 'Operating costs', accountNumber: '5300', type: 'expense', accountClass: 'expense' }, 201);
      const bill = await request('/api/bills', 'POST', { vendorId: vendor.id, issueDate: '2026-12-23', dueDate: '2026-12-30', currency: 'NZD', taxInclusive: false, lines: [{ description: 'Materials', quantity: '1', unitPrice: '115.00', taxRate: '0', accountId: cost.id }] }, 201);
      await request(`/api/bills/${bill.id}/receive`, 'POST', {});
      await request(`/api/bills/${bill.id}/payments`, 'POST', { bankAccountId: bank.id, amount: '115.00', paymentDate: '2026-12-23', referenceNumber: 'SMOKE-BILL-1' }, 201);
      const billPayId = (await request(`/api/bills/${bill.id}`, 'GET')).payments?.[0]?.id;
      const imported = await request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST', { bankAccountId: bank.id, transactions: [
        { transactionDate: '2026-12-23', amount: '50.00', type: 'credit', description: 'SMOKE Customer INV part', reference: 'SMOKE-P1' },
        { transactionDate: '2026-12-23', amount: '100.00', type: 'debit', description: 'SMOKE Hardware NZ EFTPOS', reference: 'SMK-00123' },
        { transactionDate: '2026-12-23', amount: '115.00', type: 'debit', description: 'SMOKE Vendor Supplies Ltd BILL-0001', reference: 'SMOKE-BILL-1' },
      ] }, 201);
      const txInv = imported.transactions.find(t => t.description.includes('Customer'))!;
      const txExp = imported.transactions.find(t => t.description.includes('Hardware'))!;
      const txBill = imported.transactions.find(t => t.description.includes('Vendor'))!;
      const suggestions: Record<string, unknown> = {};
      for (const t of imported.transactions) suggestions[t.description] = (await request(`/api/bank-transactions/${t.id}/suggestions`, 'GET')).suggestions;
      const suggestedFeed = async () => (await request<{ transactions: BankTransactionDto[] }>(`/api/bank-transactions?status=suggested&bankAccountId=${bank.id}`, 'GET')).transactions.map(t => t.id).sort();
      expect(await suggestedFeed()).toEqual([txInv.id, txExp.id, txBill.id].sort());
      type Row = Record<'journal' | 'entry_number' | 'description' | 'reference_type' | 'status' | 'account_number' | 'name' | 'debit_amount' | 'credit_amount', string>;
      const journalRows = async () => await sql.unsafe(`SELECT je.id AS journal, je.entry_number, je.description, je.reference_type, je.status, a.account_number, a.name, l.debit_amount, l.credit_amount FROM journal_entry_lines l JOIN journal_entries je ON je.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id ORDER BY je.created_at, l.line_order`) as unknown as Row[];
      const net = (list: Row[]) => list.reduce((s, r) => s + Math.round(Number(r.debit_amount) * 100) - Math.round(Number(r.credit_amount) * 100), 0);
      const balances = (list: Row[]) => Object.fromEntries([...new Set(list.map(r => r.account_number))].sort().map(number => [number, net(list.filter(r => r.account_number === number))]));
      const expectBalanced = (list: Row[]) => { for (const journal of new Set(list.map(r => r.journal))) expect(net(list.filter(r => r.journal === journal)), `journal ${journal}`).toBe(0); };
      const before = await journalRows();
      const session = await request('/api/reconciliation-sessions', 'POST', { bankAccountId: bank.id, statementStartDate: '2026-12-01', statementEndDate: '2026-12-31', statementOpeningBalance: '0', statementClosingBalance: '-165.00' }, 201);
      await request(`/api/reconciliation-sessions/${session.id}/matches/confirm`, 'POST', { matches: [
        { bankTransactionId: txExp.id, bookItemType: 'expense', bookItemId: expense.id, status: 'confirmed' },
        { bankTransactionId: txBill.id, bookItemType: 'bill_payment', bookItemId: billPayId, status: 'confirmed' },
        { bankTransactionId: txInv.id, bookItemType: 'payment', bookItemId: pay1.id, status: 'confirmed' },
      ] });
      const rows = await journalRows();
      const sum = (number: string) => balances(rows)[number];
      const smokeNumber = rows.find(r => r.name === 'SMOKE Test Bank')!.account_number;
      const suggested = (d: string) => (suggestions[Object.keys(suggestions).find(k => k.includes(d))!] as Array<{ id: string; type: string }>);
      expect(suggested('Customer'), 'recorded 50.00 invoice payment should be suggested').toContainEqual(expect.objectContaining({ id: pay1.id, type: 'payment' }));
      expect(suggested('Vendor'), 'recorded 115.00 bill payment should be suggested').toContainEqual(expect.objectContaining({ id: billPayId, type: 'bill_payment' }));
      expect(sum(smokeNumber)).toBe(-16500);
      expect(sum('1110')).toBe(0);

      // The posting is correct double entry: every journal balances, and the
      // imported lines only ever touch the holding account, which matching clears.
      expectBalanced(rows);
      expect(balances(before)).toMatchObject({ '1110': -5000, [smokeNumber]: -28000, SUSPENSE: 16500 });
      const importLines = rows.filter(r => r.reference_type === 'bank_transaction');
      const matchLines = rows.filter(r => r.reference_type === 'bank_reconciliation_accept');
      expect(net(importLines.filter(r => r.account_number === 'SUSPENSE'))).toBe(16500);
      expect(net(matchLines.filter(r => r.account_number === 'SUSPENSE'))).toBe(-16500);
      for (const generic of ['4900', '5000']) {
        expect([...importLines, ...matchLines].filter(r => r.account_number === generic)).toEqual([]);
      }
      expect(sum('SUSPENSE')).toBe(0);
      expect(sum('5000')).toBe(net(rows.filter(r => r.reference_type === 'expense' && r.account_number === '5000')));
      // Matching adds journals; it never rewrites the ones already posted.
      const originals = new Set(before.map(r => r.journal));
      expect(rows.filter(r => originals.has(r.journal))).toEqual(before);
      expect((await request<{ isReconciled: boolean }>(`/api/reconciliation-sessions/${session.id}/summary`, 'GET')).isReconciled).toBe(true);

      // A matched settlement is not offered to another identical statement line.
      const repeat = await request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST', { bankAccountId: bank.id, transactions: [
        { transactionDate: '2026-12-23', amount: '50.00', type: 'credit', description: 'SMOKE Customer second receipt', reference: 'SMOKE-P1' },
        { transactionDate: '2026-12-23', amount: '115.00', type: 'debit', description: 'SMOKE Vendor second payment', reference: 'SMOKE-BILL-1' },
        { transactionDate: '2026-12-23', amount: '100.00', type: 'debit', description: 'SMOKE Hardware second purchase' },
      ] }, 201);
      const suggestedIds = async (id: string) => (await request<{ suggestions: Array<{ id: string }> }>(`/api/bank-transactions/${id}/suggestions`, 'GET')).suggestions.map(s => s.id);
      for (const t of repeat.transactions) {
        const ids = await suggestedIds(t.id);
        for (const settled of [pay1.id, billPayId, expense.id]) expect(ids).not.toContain(settled);
      }
      expect(await suggestedFeed()).toEqual([]);

      // Undoing the cross-bank matches restores the ledger and the suggestion.
      const beforeUndo = balances(await journalRows());
      const repeatEffect: Record<string, number> = { [smokeNumber]: -16500, SUSPENSE: 16500 };
      for (const id of [txInv.id, txExp.id, txBill.id]) await request(`/api/bank-transactions/${id}/undo`, 'POST', { reason: 'Matched in error', reversalDate: '2026-12-23' });
      const undone = await journalRows();
      expectBalanced(undone);
      expect(beforeUndo[smokeNumber]).toBe(-16500 + repeatEffect[smokeNumber]);
      const restored = balances(undone);
      for (const [number, amount] of Object.entries(balances(before))) expect(restored[number] - (repeatEffect[number] ?? 0), `account ${number}`).toBe(amount);
      expect((await sql.unsafe('SELECT status FROM payments WHERE id=?', [pay1.id]))[0]?.status).toBe('completed');
      expect(await suggestedIds(txInv.id)).toContain(pay1.id);
      expect(await suggestedIds(txBill.id)).toContain(billPayId);
    } finally { await sql.end({ timeout: 5 }); }
  }));
});
