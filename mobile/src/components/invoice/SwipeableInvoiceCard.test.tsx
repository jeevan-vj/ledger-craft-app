import React from 'react';
import { render } from '@testing-library/react-native';
import SwipeableInvoiceCard from './SwipeableInvoiceCard';
import type { Invoice } from '@/types/invoice';

const base = {
  id: 'inv-2',
  invoiceNumber: 'INV-2026-0002',
  date: '2026-11-20',
  dueDate: '2026-12-05',
  status: 'overdue',
  currency: 'NZD',
  total: 2300,
  customer: { id: 'c1', name: 'Tui Architecture Ltd' },
} as unknown as Invoice;

function renderCard(invoice: Invoice) {
  return render(
    <SwipeableInvoiceCard
      invoice={invoice}
      onPress={jest.fn()}
      onStatusChange={jest.fn()}
      formatCurrency={(amount) => `$${amount.toFixed(2)}`}
      formatDate={(value) => value}
    />,
  );
}

describe('SwipeableInvoiceCard', () => {
  it('labels the date it shows as the due date', () => {
    // INV-2026-0001 was dated 5 Nov but the list showed "5 Dec 2026" with no label.
    expect(renderCard(base).getByText('INV-2026-0002 · Due 2026-12-05')).toBeTruthy();
  });

  it('shows what is still owed on a part-paid invoice', () => {
    const { getByText } = renderCard({ ...base, totalPaidText: '1000.00', balanceDueText: '1300.00', balanceDue: 1300 } as Invoice);
    expect(getByText('Overdue · $1300.00 due')).toBeTruthy();
  });

  it('keeps the plain status when nothing has been paid', () => {
    const { getByText } = renderCard({ ...base, totalPaidText: '0.00', balanceDueText: '2300.00', balanceDue: 2300 } as Invoice);
    expect(getByText('Overdue')).toBeTruthy();
  });

  it('offers only valid status moves and routes paid through payment capture', () => {
    const sent = renderCard({ ...base, status: 'sent', balanceDue: 2300 } as Invoice);
    expect(sent.queryByLabelText('Mark invoice Draft')).toBeNull();
    expect(sent.getByLabelText('Mark invoice Overdue')).toBeTruthy();
    expect(sent.getByLabelText('Mark invoice Record payment')).toBeTruthy();
    sent.unmount();

    const paid = renderCard({ ...base, status: 'paid', balanceDue: 0 } as Invoice);
    expect(paid.queryByLabelText('Mark invoice Draft')).toBeNull();
    expect(paid.queryByLabelText('Mark invoice Sent')).toBeNull();
    expect(paid.queryByLabelText('Mark invoice Overdue')).toBeNull();
  });
});
