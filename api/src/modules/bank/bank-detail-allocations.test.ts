import { describe, expect, it } from 'vitest';
import type { BankAccountDto, BankTransactionDto, BillDto, FinancialReportResponse, InvoiceDto } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { settlementFixture } from '../currency/settlement.test-helper';

type Fixture = Awaited<ReturnType<typeof settlementFixture>>;
const run = (test: (f: Fixture) => Promise<void>) => async () => withTestDb(async () => {
  const f = await settlementFixture();
  try { await test(f); } finally { await f.sql.end({ timeout: 5 }); }
});

const line = (f: Fixture, amount: string, type: 'debit' | 'credit') => f.request<BankTransactionDto>('/api/bank-transactions', 'POST',
  { bankAccountId: f.bank.id, transactionDate: '2026-10-12', description: 'Bank line', amount, type }, 201);
const read = (f: Fixture, id: string) => f.request<BankTransactionDto>(`/api/bank-transactions/${id}`, 'GET');

async function books(f: Fixture) {
  const report = await f.request<FinancialReportResponse>('/api/reports/financial?from=2026-10-01&to=2026-10-31&basis=accrual', 'GET');
  expect(report.trialBalance.balanced && report.balanceSheet.balanced).toBe(true);
  const closing = (number: string) => report.trialBalance.rows.find((row) => row.accountNumber === number)?.balance ?? '0.00';
  return { holding: closing('SUSPENSE'), cost: closing('5300'), cash: report.cashFlow.closingCash };
}

/** What earlier releases stored: the allocation and the document balance, with no journal and no payment. */
async function allocatedBefore(f: Fixture, id: string, amount: string, document?: { type: 'invoice' | 'bill'; id: string }) {
  if (!document) {
    await f.sql.unsafe("INSERT INTO bank_transaction_splits (id,organisation_id,transaction_id,category,amount) SELECT ?,organisation_id,id,'Fuel',? FROM bank_transactions WHERE id=?", [crypto.randomUUID(), amount, id]);
    return;
  }
  await f.sql.unsafe("INSERT INTO bank_transaction_document_connections (id,organisation_id,transaction_id,document_type,document_id,document_number,amount) SELECT ?,organisation_id,id,?,?,'DOC-1',? FROM bank_transactions WHERE id=?", [crypto.randomUUID(), document.type, document.id, amount, id]);
  if (document.type === 'invoice') await f.sql.unsafe("UPDATE invoices SET total_paid=?, balance_due='0.00', payment_status='paid', status='paid' WHERE id=?", [amount, document.id]);
  else await f.sql.unsafe("UPDATE bills SET total_paid=?, balance_due='0', payment_status='paid' WHERE id=?", [amount, document.id]);
}

describe('bank transaction details', () => {
  it('refuses allocations that would not reach the accounts, and changes nothing', run(async (f) => {
    const deposit = await line(f, '50', 'credit');
    await f.request(`/api/invoices/${f.invoice.id}`, 'PATCH', { status: 'sent' });
    const invoice = await f.request<InvoiceDto>(`/api/invoices/${f.invoice.id}`, 'GET');
    for (const input of [{ splits: [{ category: 'Sales', amount: '50' }] }, { documentConnections: [{ documentType: 'invoice', documentId: invoice.id, amount: '50' }] }]) {
      const refused = await f.request<{ error: { code: string } }>(`/api/bank-transactions/${deposit.id}/details`, 'PUT', input, 422);
      expect(refused.error.code).toBe('ALLOCATE_IN_RECONCILIATION');
    }
    expect(await read(f, deposit.id)).toMatchObject({ splits: [], documentConnections: [], isReconciled: false });
    expect(await f.request<InvoiceDto>(`/api/invoices/${invoice.id}`, 'GET')).toMatchObject({ totalPaid: invoice.totalPaid, balanceDue: invoice.balanceDue });
  }));

  it('adds files before and after a line is reconciled, once each', run(async (f) => {
    const fuel = await line(f, '115', 'debit');
    const [{ organisation_id: organisationId }] = await f.sql.unsafe('SELECT organisation_id FROM bank_transactions WHERE id=?', [fuel.id]) as Array<{ organisation_id: string }>;
    const file = (name: string) => ({ objectKey: `${organisationId}/bank_attachment/${name}`, filename: name, contentType: 'application/pdf', size: 10 });
    const attach = (name: string) => f.request<BankTransactionDto>(`/api/bank-transactions/${fuel.id}/details`, 'PUT', { attachments: [file(name)] });
    await attach('receipt.pdf');
    await f.request(`/api/bank-transactions/${fuel.id}/accept`, 'POST', { splits: [{ accountId: f.cost.id, amount: '115' }] }, 201);
    await attach('invoice.pdf');
    const saved = await attach('invoice.pdf');
    expect(saved.attachments.map((item) => item.filename).sort()).toEqual(['invoice.pdf', 'receipt.pdf']);
    expect(saved.splits).toHaveLength(1);
  }));

  it('posts a copy like any manual transaction', run(async (f) => {
    const fuel = await line(f, '115', 'debit');
    const before = await books(f);
    const copy = await f.request<BankTransactionDto>(`/api/bank-transactions/${fuel.id}/duplicate`, 'POST', {}, 201);
    expect(await books(f)).toEqual({ ...before, holding: '230.00', cash: '-230.00' });
    expect((await f.request<BankAccountDto>(`/api/bank-accounts/${f.bank.id}`, 'GET')).currentBalance).toBe('-230.00');
    await f.request(`/api/bank-transactions/${copy.id}/accept`, 'POST', { splits: [{ accountId: f.cost.id, amount: '115' }] }, 201);
    expect(await books(f)).toEqual({ holding: '115.00', cost: '115.00', cash: '-230.00' });
  }));

  it('clears an old split so the line can be coded', run(async (f) => {
    const fuel = await line(f, '115', 'debit');
    await allocatedBefore(f, fuel.id, '115');
    const code = () => ({ splits: [{ accountId: f.cost.id, amount: '115' }] });
    await f.request(`/api/bank-transactions/${fuel.id}/accept`, 'POST', code(), 409);
    const before = await books(f);
    expect(await f.request<BankTransactionDto>(`/api/bank-transactions/${fuel.id}/allocations`, 'DELETE')).toMatchObject({ splits: [], isReconciled: false });
    expect(await books(f)).toEqual(before);
    await f.request(`/api/bank-transactions/${fuel.id}/accept`, 'POST', code(), 201);
    expect(await books(f)).toMatchObject({ holding: '0.00', cost: '115.00' });
    // A posted reconciliation is undone with its own reversal, never cleared.
    await f.request(`/api/bank-transactions/${fuel.id}/allocations`, 'DELETE', undefined, 409);
    expect((await read(f, fuel.id)).splits).toHaveLength(1);
  }));

  it.each(['invoice', 'bill'] as const)('clears an old %s link, and reopens the balance', (type) => run(async (f) => {
    const id = String(type === 'invoice' ? f.invoice.id : f.bill.id);
    const get = () => f.request<InvoiceDto | BillDto>(`/api/${type}s/${id}`, 'GET');
    if (type === 'invoice') await f.request(`/api/invoices/${id}`, 'PATCH', { status: 'sent' });
    else await f.request(`/api/bills/${id}/receive`, 'POST', {});
    await f.sql.unsafe(`UPDATE ${type}s SET currency='NZD' WHERE id=?`, [id]);
    const open = await get();
    const deposit = await line(f, open.total, type === 'invoice' ? 'credit' : 'debit');
    await allocatedBefore(f, deposit.id, open.total, { type, id });
    expect(await get()).toMatchObject({ balanceDue: '0.00' });
    await f.request(`/api/bank-transactions/${deposit.id}/allocations`, 'DELETE');
    expect(await get()).toMatchObject({ totalPaid: '0.00', balanceDue: open.balanceDue, paymentStatus: 'unpaid' });
    expect(await read(f, deposit.id)).toMatchObject({ documentConnections: [] });
    await f.request(`/api/bank-transactions/${deposit.id}/allocations`, 'DELETE', undefined, 409);
  })());

  it('returns an invoice that was never issued to draft', run(async (f) => {
    await f.sql.unsafe("UPDATE invoices SET currency='NZD' WHERE id=?", [f.invoice.id]);
    const deposit = await line(f, '100', 'credit');
    await allocatedBefore(f, deposit.id, '100', { type: 'invoice', id: String(f.invoice.id) });
    await f.request(`/api/bank-transactions/${deposit.id}/allocations`, 'DELETE');
    expect(await f.request<InvoiceDto>(`/api/invoices/${f.invoice.id}`, 'GET')).toMatchObject({ status: 'draft', totalPaid: '0.00', balanceDue: '100.00' });
  }));
});
