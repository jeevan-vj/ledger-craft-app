/** @jest-environment ./jest.nz-environment.js */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FxRevaluationPanel } from '@/components/accounting/FxRevaluationPanel';
import { LedgerAuditPanel } from '@/components/accounting/LedgerAuditPanel';
import { StatementWorkspacePanel } from '@/components/banking/StatementWorkspacePanel';
import { InvoiceCreditNotesSection } from '@/components/invoice/InvoiceCreditNotesSection';
import { CompanyTaxPanel } from '@/components/reports/CompanyTaxPanel';
import { GstPreparationPanel } from '@/components/reports/GstPreparationPanel';
import { dateForPreset } from '@/components/ui/datePickerModel';
import { emptyTransactionDraft, emptyTransferDraft } from '@/features/banking/model/bankingForms';
import { defaultInvoiceDates } from '@/features/invoices/firstInvoiceModel';
import { defaultBillDates } from '@/features/purchases/model/purchaseForms';
import AccountingToolsScreen from '@/screens/accounting/AccountingToolsScreen';

jest.mock('@/features/accounting/accountingApi', () => ({ accountingApi: { accounts: jest.fn().mockResolvedValue([{ id: 'cash', name: 'Cash', currency: 'NZD', isActive: true, accountClass: 'asset' }]), scope: jest.fn().mockResolvedValue({ ownerId: 'owner', organisationId: 'company' }), audit: jest.fn().mockResolvedValue({ warnings: [], findings: [{ key: 'expense:1', fingerprint: 'a'.repeat(64), type: 'expense_gst', description: 'Legacy claim', requiresReceiptConfirmation: false, actual: {}, expected: {} }] }) } }));
jest.mock('@/features/accounting/fxRevaluationApi', () => ({ fxRevaluationApi: { rates: jest.fn().mockResolvedValue([]) } }));
jest.mock('@/features/banking/api/settlementMatchingApi', () => ({ settlementMatchingApi: { sessions: jest.fn().mockResolvedValue([]) } }));
jest.mock('@/components/banking/StatementSummaryPanel', () => ({ StatementSummaryPanel: () => null }));
jest.mock('@/features/reports/api/gstPreparationApi', () => ({ gstPreparationApi: { listDrafts: jest.fn().mockResolvedValue([]), companyDrafts: jest.fn().mockResolvedValue([]) } }));
jest.mock('@/features/reports/model/gstMyIrCsvShare', () => ({ shareGstMyIrCsv: jest.fn() }));
jest.mock('@/features/invoices/api/creditNotesApi', () => ({ creditNotesApi: { list: jest.fn().mockResolvedValue([]), banks: jest.fn().mockResolvedValue([]) } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/hooks/useTabScreenInsets', () => ({ useTabScreenInsets: () => ({ bottomPadding: 40 }) }));

// 9:30 am on Sunday 1 November in New Zealand. In UTC it is still 31 October, so a UTC default
// lands in the wrong day, the wrong month and the wrong GST period.
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-10-31T20:30:00Z'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'],
  });
});
afterEach(() => jest.useRealTimers());

const today = '2026-11-01';

it('runs in New Zealand time', () => {
  expect(new Date().getDate()).toBe(1);
  expect(new Date().getUTCDate()).toBe(31);
});

it('dates new bank entries and transfers today', () => {
  expect(emptyTransactionDraft().transactionDate).toBe(today);
  expect(emptyTransferDraft().transactionDate).toBe(today);
});

it('dates a new bill today and keeps the full 20 days to pay', () => {
  expect(defaultBillDates()).toEqual({ issueDate: today, dueDate: '2026-11-21' });
});

it("adds a supplier's payment terms without losing a day", () => {
  expect(dateForPreset(7, today)).toBe('2026-11-08');
});

it('dates a new invoice today and keeps the full 30 days to pay', () => {
  expect(defaultInvoiceDates()).toEqual({ date: today, dueDate: '2026-12-01' });
});

it('starts GST and company tax preparation in the current period', () => {
  const gst = render(<GstPreparationPanel />);
  expect(gst.getByLabelText('GST period start').props.value).toBe(today);
  expect(gst.getByLabelText('GST period end').props.value).toBe(today);
  const tax = render(<CompanyTaxPanel />);
  expect(tax.getByLabelText('Company tax period end').props.value).toBe(today);
});

it('dates ledger corrections, FX revaluation and journals today', async () => {
  const audit = render(<LedgerAuditPanel />);
  fireEvent.press(audit.getByText('Scan ledger'));
  await waitFor(() => expect(audit.getByLabelText('Correction posting date').props.value).toBe(today));
  const fx = render(<FxRevaluationPanel />);
  fireEvent.press(fx.getByText('Review period-end FX'));
  await waitFor(() => expect(fx.getByLabelText('FX valuation date').props.value).toBe(today));
  const journal = render(<AccountingToolsScreen />);
  await waitFor(() => expect(journal.getByLabelText('Journal date').props.value).toBe(today));
});

it('dates a bank statement and a credit note today', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const statement = render(<QueryClientProvider client={client}><StatementWorkspacePanel bankAccountId="bank" canWrite /></QueryClientProvider>);
  fireEvent.press(statement.getByText('Start bank statement'));
  expect(statement.getByLabelText('Statement start date').props.value).toBe(today);
  expect(statement.getByLabelText('Statement end date').props.value).toBe(today);
  client.clear();
  const invoice = { id: 'invoice', status: 'sent', currency: 'NZD' };
  const credit = render(<InvoiceCreditNotesSection ownerId="owner" invoice={invoice as never} canWrite onChanged={jest.fn()} />);
  fireEvent.press(credit.getByText('Show credit notes'));
  await waitFor(() => expect(credit.getByLabelText('Credit note date').props.value).toBe(today));
});

// The forms above are examples. This covers the rest, and any form added later.
it('never takes a calendar date from the UTC clock', () => {
  const root = path.resolve(__dirname, '..');
  const utcToday = /new Date\((Date\.now\(\)[^;\n]*)?\)\s*\.toISOString\(\)\s*\.(slice|substring|split)\(\s*(0\s*,\s*10|'T'|"T")/;
  const offenders = fs.readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.test\./.test(file))
    .filter((file) => utcToday.test(fs.readFileSync(path.join(root, file), 'utf8')));
  expect(offenders).toEqual([]);
});
