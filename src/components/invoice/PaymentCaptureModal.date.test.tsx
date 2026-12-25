import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Invoice } from '@/types';
import { PaymentCaptureModal } from './PaymentCaptureModal';

vi.mock('@/components/ui/calendar', () => ({
  Calendar: ({ onSelect }: { onSelect: (date: Date) => void }) => (
    <button type="button" onClick={() => onSelect(new Date(2026, 11, 1))}>Choose December 1</button>
  ),
}));
vi.mock('@/features/accounting-completion/invoicePaymentRecovery', () => ({
  readPendingInvoicePayment: vi.fn(async () => undefined),
  resumePendingInvoicePayment: vi.fn(),
  discardPendingInvoicePayment: vi.fn(),
}));

beforeAll(() => { vi.stubEnv('TZ', 'Pacific/Auckland'); });
afterAll(() => { vi.unstubAllEnvs(); });

it('saves the chosen Auckland day, not the previous UTC day in an earlier GST period', async () => {
  expect(new Date(2026, 11, 1).getTimezoneOffset()).toBe(-780);
  const record = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(
    <PaymentCaptureModal
      open
      onOpenChange={vi.fn()}
      invoice={{
        id: '33333333-3333-3333-3333-333333333333', invoiceNumber: 'INV-1', customerId: 'c1',
        date: '2026-09-15', dueDate: '2026-10-15', items: [], subtotal: 1200, taxAmount: 0,
        total: 1200, balanceDue: 1200, status: 'sent', currency: 'NZD',
      } as Invoice}
      onPaymentRecord={record}
    />,
  );
  await user.click(screen.getByRole('button', { name: /^\d{2} \w{3} \d{4}$/ }));
  await user.click(screen.getByRole('button', { name: 'Choose December 1' }));
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: /review payment/i }));
  await user.click(screen.getByRole('button', { name: 'Record Payment' }));
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ paymentDate: '2026-12-01' }));
});
