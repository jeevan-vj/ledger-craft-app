import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { bankApi } from '@/features/bank/api/bankApi';
import { useReceivingAccount } from '@/features/payments/useReceivingAccount';
import type { EnhancedInvoice } from '@/types/payment';
import { PaymentForm } from './PaymentForm';
import { ReceivingAccountField } from './ReceivingAccountField';

vi.mock('@/features/bank/api/bankApi', () => ({ bankApi: { listAccounts: vi.fn(), defaultAccountId: vi.fn() } }));
vi.mock('@/features/accounting-completion/invoicePaymentRecovery', () => ({ readPendingInvoicePayment: vi.fn(async () => undefined) }));

const account = (id: string, accountName: string, extra = {}) => ({ id, accountName, accountType: 'checking', currency: 'NZD', isActive: true, ...extra });
beforeEach(() => {
  vi.mocked(bankApi.listAccounts).mockResolvedValue([
    account('cheque', 'Business Cheque'), account('till', 'Shop Till'), account('counter', 'Front counter'),
    account('old', 'Closed account', { isActive: false }), account('usd', 'US Dollars', { currency: 'USD' }),
  ] as never);
  vi.mocked(bankApi.defaultAccountId).mockResolvedValue('cheque');
});

function Harness({ method }: { method: string }) {
  const state = useReceivingAccount(method);
  return <ReceivingAccountField state={state} />;
}

it('defaults per method, keeps a choice for its method, and offers only accounts that can receive the money', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Harness method="bank_transfer" />);
  await screen.findByRole('option', { name: 'Business Cheque' });
  const field = screen.getByLabelText(/paid into/i);
  expect(field).toHaveValue('cheque');
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Business Cheque', 'Shop Till', 'Front counter']);
  rerender(<Harness method="cash" />);
  expect(field).toHaveValue('till');
  await user.selectOptions(field, 'counter');
  expect(field).toHaveValue('counter');
  rerender(<Harness method="bank_transfer" />);
  expect(field).toHaveValue('cheque');
});

it('says where the money will go when accounts cannot be loaded', async () => {
  vi.mocked(bankApi.listAccounts).mockRejectedValue(new Error('403'));
  render(<Harness method="cash" />);
  expect(await screen.findByRole('status')).toHaveTextContent(/usual account/);
});

it('sends the chosen account with the payment', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const invoice = { id: '33333333-3333-4333-8333-333333333333', invoiceNumber: 'INV-1', date: '2026-10-02', dueDate: '2026-10-31', total: 1150, balanceDue: 1150, totalPaid: 0, currency: 'NZD', items: [], subtotal: 1000, taxAmount: 150, status: 'sent', paymentStatus: 'unpaid' } as unknown as EnhancedInvoice;
  render(<PaymentForm invoice={invoice} onSubmit={onSubmit} onCancel={vi.fn()} />);
  await screen.findByRole('option', { name: 'Front counter' });
  await user.selectOptions(screen.getByLabelText(/paid into/i), 'counter');
  await user.click(screen.getByRole('button', { name: /record payment/i }));
  await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ bankAccountId: 'counter' })));
});
