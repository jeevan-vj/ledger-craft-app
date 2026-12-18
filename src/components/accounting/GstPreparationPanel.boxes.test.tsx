import { render, screen } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { GstPreparationPanel } from './GstPreparationPanel';

const ids = { journals: [], journalLines: [], invoices: [], bills: [], expenses: [], payments: [], billPayments: [], creditNotes: [], creditNoteRefunds: [] };
const counts = { journals: 0, journalLines: 0, invoices: 0, bills: 0, expenses: 0, payments: 0, billPayments: 0, creditNotes: 0, creditNoteRefunds: 0 };
// Oct–Nov 2026 test company: $135 of purchases, of which $20 bank fees are exempt.
const gst = {
  basis: 'invoice', from: '2026-10-01', to: '2026-11-30', baseCurrency: 'NZD',
  totalSales: '4025.00', totalPurchases: '135.00', zeroRatedSales: '0.00', claimablePurchases: '115.00',
  gstOnSales: '525.00', gstOnPurchases: '15.00', netGstPosition: '510.00', warnings: [],
  calculation: {
    version: 'gst-ledger-v2', fingerprint: 'a'.repeat(64), calculatedAt: '2026-12-01T00:00:00.000Z',
    period: { from: '2026-10-01', to: '2026-11-30', basis: 'invoice' },
    settings: { gstRegistrationStatus: 'registered', taxId: '49098576', gstRegisteredFrom: '2026-01-01', gstAccountingBasis: 'invoice', gstFilingFrequency: 'two_monthly', gstPeriodAnchor: 3, configured: true, reviewRequired: false, warnings: [] },
    figures: { totalSales: '4025.00', totalPurchases: '135.00', gstOnSales: '525.00', gstOnPurchases: '15.00', netGst: '510.00' },
    sources: [], sourceIds: ids, sourceCounts: counts,
    myIrBoxes: { '5': '4025.00', '6': '0.00', '7': '4025.00', '8': '525.00', '9': '0.00', '10': '525.00', '11': '115.00', '12': '15.00', '13': '0.00', '14': '15.00', '15': '510.00' },
    mappingStatus: 'supported', warnings: [], requiresReview: false, result: 'payable',
  },
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const body = String(path).includes('/api/tax/gst-preparation') ? gst : { bankAccounts: [], transactions: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});

it('shows the myIR boxes, with Box 11 as claimable purchases and total purchases marked as including exempt', async () => {
  render(<GstPreparationPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Prepare GST worksheet' }));
  const box11 = await screen.findByRole('row', { name: /^Box 11 .*115\.00/ });
  expect(box11).toBeInTheDocument();
  expect(screen.getByRole('row', { name: /^Box 15 .*510\.00 to pay/ })).toBeInTheDocument();
  expect(screen.getByText('All purchases including GST, including exempt').closest('div')).toHaveTextContent('NZD 135.00');
  expect(screen.queryByText('Total purchases including GST')).not.toBeInTheDocument();
});
