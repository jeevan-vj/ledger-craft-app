import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SharedInvoice from '../SharedInvoice';
import { InvoicesApiError, invoicesApi } from '@/features/invoices/api/invoicesApi';
import { generateInvoicePdf } from '@/utils/pdfUtils';

vi.mock('@/features/invoices/api/invoicesApi', () => ({
  invoicesApi: { getShared: vi.fn() },
  InvoicesApiError: class InvoicesApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.name = 'InvoicesApiError';
      this.status = status;
      this.code = code;
    }
  },
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/utils/pdfUtils', () => ({ generateInvoicePdf: vi.fn().mockResolvedValue(undefined) }));
const snapshot = {
  invoiceData: {
    id: 'invoice-1', invoiceNumber: 'INV-SHARE-1', date: '2026-09-15', dueDate: '2026-10-15',
    customer: { name: 'Recipient Ltd' }, items: [{ id: 'line-1', description: 'Design', quantity: 1, rate: 100, total: 100 }],
    subtotal: 100, taxAmount: 15, taxRate: 15, total: 115, currency: 'NZD', status: 'draft',
    notes: 'Thank you', terms: 'Due in 30 days',
  },
  templateData: { templateName: 'classic', businessProfile: { name: 'Sender Ltd', bankAccountName: 'Sender Account', bankAccountNumber: '12-3456-7890123-00' } },
};
function mount() {
  return render(<MemoryRouter initialEntries={['/shared/invoice/token']}><Routes><Route path="/shared/invoice/:shareToken" element={<SharedInvoice />} /></Routes></MemoryRouter>);
}
beforeEach(() => { vi.clearAllMocks(); vi.mocked(invoicesApi.getShared).mockResolvedValue(snapshot as never); });
it('shows the recipient invoice with its bank details and actual tax rate', async () => {
  mount();
  expect(await screen.findByText('Recipient Ltd')).toBeInTheDocument();
  expect(screen.getByText('Sender Account')).toBeInTheDocument();
  expect(screen.getByText('12-3456-7890123-00')).toBeInTheDocument();
  expect(screen.getByText(/15\.00%/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open in EasyBizInvoice' })).toHaveAttribute(
    'href',
    'easybizinvoice://shared/invoice/token',
  );
  expect(screen.getByRole('link', { name: 'Get the app' })).toHaveAttribute(
    'href',
    expect.stringContaining('apps.apple.com'),
  );
});
it('downloads the rendered invoice, excluding page controls', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
  await waitFor(() => expect(generateInvoicePdf).toHaveBeenCalled());
  const element = vi.mocked(generateInvoicePdf).mock.calls[0][1];
  expect(element).toBeInstanceOf(HTMLElement);
  expect(element.textContent).toContain('Recipient Ltd');
  expect(element.textContent).not.toContain('Download PDF');
});
it('explains an invalid or expired link without offering a download', async () => {
  vi.mocked(invoicesApi.getShared).mockResolvedValue(null);
  mount();
  expect(await screen.findByText('Invoice Not Found')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument();
});
it('explains a revoked or expired link without a download or a generic failure', async () => {
  vi.mocked(invoicesApi.getShared).mockRejectedValue(
    new InvoicesApiError('This link is no longer active.', 410, 'SHARE_INACTIVE'),
  );
  mount();
  expect(await screen.findByText('This link is no longer active')).toBeInTheDocument();
  expect(screen.queryByText('Failed to load invoice')).not.toBeInTheDocument();
  expect(screen.queryByText('Invoice Not Found')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
});
it('keeps a connection failure on the generic error path', async () => {
  vi.mocked(invoicesApi.getShared).mockRejectedValue(new Error('network'));
  mount();
  expect(await screen.findByText('Invoice Not Found')).toBeInTheDocument();
  expect(screen.getByText('Failed to load invoice')).toBeInTheDocument();
  expect(screen.queryByText('This link is no longer active')).not.toBeInTheDocument();
});
it('labels the persisted paid shared invoice as Paid for the buyer', async () => {
  vi.mocked(invoicesApi.getShared).mockResolvedValue({ ...snapshot, invoiceData: { ...snapshot.invoiceData, status: 'paid' } } as never);
  mount();
  expect(await screen.findByLabelText('Payment status: Paid')).toHaveTextContent('Paid');
});
it('does not label a draft snapshot as Paid even if its balance is zero', async () => {
  vi.mocked(invoicesApi.getShared).mockResolvedValue({ ...snapshot, invoiceData: { ...snapshot.invoiceData, status: 'draft', balanceDue: '0.00' } } as never);
  mount();
  expect(await screen.findByText('Recipient Ltd')).toBeInTheDocument();
  expect(screen.queryByLabelText('Payment status: Paid')).not.toBeInTheDocument();
});
it('shows cash-plus-credit settlement without calling the whole invoice Paid', async () => {
  vi.mocked(invoicesApi.getShared).mockResolvedValue({ ...snapshot, invoiceData: { ...snapshot.invoiceData, status: 'paid', totalPaid: '92.00', totalCredited: '23.00', balanceDue: '0.00' } } as never);
  mount();
  expect(await screen.findByLabelText('Payment status: Settled with credits')).toHaveTextContent('Settled with credits');
  expect(screen.queryByLabelText('Payment status: Paid')).not.toBeInTheDocument();
});
it('paints the invoice on a light page so dark mode cannot hide its title or table headers', async () => {
  mount();
  const company = await screen.findByText('Recipient Ltd');
  expect(company.closest('.print-template-wrapper')).not.toBeNull();
});
