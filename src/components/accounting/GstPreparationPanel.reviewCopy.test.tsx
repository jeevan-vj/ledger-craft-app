import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GstPreparationPanel } from './GstPreparationPanel';

const FIGURES_REVIEW = 'I have reviewed these figures.';
const BANK_REVIEW = 'I have reviewed the worksheet and bank reconciliation';

const gst = {
  basis: 'invoice',
  from: '2026-04-01',
  to: '2026-04-30',
  baseCurrency: 'NZD',
  totalSales: '115.00',
  totalPurchases: '0.00',
  gstOnSales: '15.00',
  gstOnPurchases: '0.00',
  netGstPosition: '15.00',
  warnings: [],
};

const operatingAccount = {
  id: '11111111-1111-4111-8111-111111111111',
  accountName: 'Operating',
  accountNumber: '12-3456-0000001-00',
  bankName: 'Synthetic NZ Bank',
  accountType: 'checking',
  currency: 'NZD',
  openingBalance: '0.00',
  currentBalance: '0.00',
  isActive: true,
  createdAt: '2026-04-01T00:00:00.000Z',
  updatedAt: '2026-04-01T00:00:00.000Z',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function requestedUrls() {
  return vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
}

function stubBooks(bankAccounts: unknown[], transactions: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const url = String(path);
    if (url.includes('/api/tax/gst-preparation')) return json(gst);
    if (url.startsWith('/api/bank-accounts')) return json({ bankAccounts });
    if (url.startsWith('/api/bank-transactions')) return json({ transactions });
    return json({ error: { code: 'NOT_FOUND', message: `Unexpected ${url}` } }, 404);
  }));
}

async function prepareWorksheet() {
  render(<GstPreparationPanel />);
  fireEvent.change(screen.getByLabelText('GST due date (confirm in myIR)'), { target: { value: '2026-05-28' } });
  fireEvent.click(screen.getByRole('button', { name: 'Prepare GST worksheet' }));
  expect(await screen.findByText('Invoice basis · NZD')).toBeInTheDocument();
  expect(screen.getByText('Total sales including GST').closest('div')).toHaveTextContent('NZD 115.00');
  expect(screen.getByText('Net GST position (negative is refundable)').closest('div')).toHaveTextContent('NZD 15.00');
}

describe('GST draft review confirmation', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('requires only a figures review when there are no bank accounts and no unreconciled transactions', async () => {
    stubBooks([], []);
    await prepareWorksheet();
    const confirmation = screen.getByRole('checkbox', { name: FIGURES_REVIEW });
    expect(confirmation).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: BANK_REVIEW })).not.toBeInTheDocument();
    expect(screen.getByText(/Confirm these figures before saving a draft/)).toBeInTheDocument();
    expect(screen.queryByText(/bank reconciliation/)).not.toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save GST worksheet draft' });
    expect(save).toBeDisabled();
    fireEvent.click(confirmation);
    expect(save).toBeEnabled();
    const urls = requestedUrls();
    expect(urls).toContain('/api/bank-accounts');
    expect(urls).toContain('/api/bank-transactions?status=unreconciled&pageSize=1');
  });

  it('requires the bank reconciliation review when a bank account exists', async () => {
    stubBooks([operatingAccount], []);
    await prepareWorksheet();
    expect(screen.getByRole('checkbox', { name: BANK_REVIEW })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: FIGURES_REVIEW })).not.toBeInTheDocument();
    expect(screen.getByText(/Confirm adjustments and bank reconciliation before saving a draft/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save GST worksheet draft' })).toBeDisabled();
    const urls = requestedUrls();
    expect(urls).toContain('/api/bank-accounts');
    expect(urls.some((url) => url.startsWith('/api/bank-transactions'))).toBe(false);
  });

  it('requires the bank reconciliation review when unreconciled transactions exist without a bank account', async () => {
    stubBooks([], [{ id: '22222222-2222-4222-8222-222222222222', isReconciled: false }]);
    await prepareWorksheet();
    expect(screen.getByRole('checkbox', { name: BANK_REVIEW })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: FIGURES_REVIEW })).not.toBeInTheDocument();
    expect(requestedUrls()).toContain('/api/bank-transactions?status=unreconciled&pageSize=1');
  });

  it('keeps the bank reconciliation review when bank accounts cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      const url = String(path);
      if (url.includes('/api/tax/gst-preparation')) return json(gst);
      return json({ error: { code: 'UNAVAILABLE', message: 'Bank list unavailable' } }, 503);
    }));
    await prepareWorksheet();
    expect(screen.getByRole('checkbox', { name: BANK_REVIEW })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: FIGURES_REVIEW })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
