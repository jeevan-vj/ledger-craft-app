import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import QuoteViewPage from '../QuoteViewPage';
const mocks = vi.hoisted(() => ({ refreshInvoices: vi.fn(), convert: vi.fn(), setStatus: vi.fn(), send: vi.fn(), email: 'available', refresh: vi.fn(async () => {}), quote: { id: 'quote-1', quoteNumber: 'QUO-1', kind: 'quote', status: 'accepted', total: '115.00', currency: 'NZD', items: [], expiryDate: '2099-01-01', revision: 1, customerDetails: { name: 'Buyer', email: 'buyer@example.test' } } }));
vi.mock('@/hooks/useAppData', () => ({ useAppData: () => ({ refreshInvoices: mocks.refreshInvoices }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/features/quotes/hooks/useQuotes', () => ({ useQuoteQuery: () => ({ data: mocks.quote }), useRefreshQuotes: () => mocks.refresh }));
vi.mock('@/features/quotes/api/quotesApi', () => ({ quotesApi: { convert: mocks.convert, setStatus: mocks.setStatus, send: mocks.send }, quoteShareUrl: vi.fn() }));
vi.mock('@/components/invoice/preview/InvoicePreview', () => ({ default: () => <div>Quote preview</div> }));
vi.mock('@/features/quotes/components/QuoteTimeline', () => ({ QuoteTimeline: () => null }));
vi.mock('@/services/capabilitiesService', () => ({ getServerCapabilities: async () => ({ email: mocks.email, ai: 'unavailable', stripe: 'unavailable' }) }));
beforeEach(() => { vi.clearAllMocks(); mocks.email = 'available'; mocks.convert.mockResolvedValue({ invoice: { id: 'invoice-1' } }); mocks.setStatus.mockResolvedValue({}); });
it.each(['accepted', 'sent'])('refreshes saved invoices before navigating from a %s quote', async status => {
 mocks.quote.status = status;
 let complete!: () => void;
 mocks.refreshInvoices.mockImplementation(() => new Promise<void>(resolve => { complete = resolve; }));
 render(<MemoryRouter initialEntries={['/quotes/quote-1']}><Routes><Route path="/quotes/:id" element={<QuoteViewPage />} /><Route path="/invoices/:id" element={<div>New invoice</div>} /></Routes></MemoryRouter>);
 if (status === 'accepted') fireEvent.click(screen.getByRole('button', { name: 'Convert to invoice' }));
 else { fireEvent.click(screen.getByRole('button', { name: 'Mark accepted and convert' })); fireEvent.click(screen.getByRole('button', { name: 'Accept and convert' })); }
 await waitFor(() => expect(mocks.refreshInvoices).toHaveBeenCalledTimes(1));
 expect(screen.queryByText('New invoice')).not.toBeInTheDocument();
 await act(async () => complete());
 expect(await screen.findByText('New invoice')).toBeInTheDocument();
 expect(mocks.convert).toHaveBeenCalledTimes(1);
});

const show = () => render(<MemoryRouter initialEntries={['/quotes/quote-1']}><Routes><Route path="/quotes/:id" element={<QuoteViewPage />} /></Routes></MemoryRouter>);

it('emails a draft to the saved customer address and reuses the key when a failed send is retried', async () => {
  mocks.quote.status = 'draft';
  mocks.send.mockRejectedValueOnce(new Error('Failed to send quote email')).mockResolvedValueOnce({});
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Send email' }));
  expect(screen.getByLabelText('To')).toHaveValue('buyer@example.test');
  fireEvent.change(screen.getByLabelText('Message (optional)'), { target: { value: ' Thanks for today ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send quote' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to send quote email');
  fireEvent.click(screen.getByRole('button', { name: 'Send quote' }));
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  expect(mocks.send).toHaveBeenCalledTimes(2);
  expect(mocks.send.mock.calls[0].slice(0, 2)).toEqual(['quote-1', { to: ['buyer@example.test'], message: 'Thanks for today' }]);
  expect(mocks.send.mock.calls[1][2]).toBe(mocks.send.mock.calls[0][2]);
  expect(screen.queryByLabelText('To')).not.toBeInTheDocument();
});

it('does not send to an invalid address', async () => {
  mocks.quote.status = 'sent';
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Resend email' }));
  fireEvent.change(screen.getByLabelText('To'), { target: { value: 'nope' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send quote' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('not a valid email');
  expect(mocks.send).not.toHaveBeenCalled();
});

it('offers the share link when the server has no email', async () => {
  mocks.quote.status = 'draft';
  mocks.email = 'unavailable';
  show();
  expect(await screen.findByText(/Email isn't available right now/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Send email' })).not.toBeInTheDocument();
});
