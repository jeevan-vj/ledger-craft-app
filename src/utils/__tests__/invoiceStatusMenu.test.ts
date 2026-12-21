import { describe, expect, it } from 'vitest';
import { invoiceStatusMenuOptions } from '../invoiceStatusMenu';

const values = (status: string, balanceDue = 100) => invoiceStatusMenuOptions({ status, balanceDue, total: 115 }).map((option) => option.value);

describe('invoiceStatusMenuOptions', () => {
  it('never offers draft once an invoice is posted', () => {
    for (const status of ['sent', 'overdue', 'paid', 'cancelled']) {
      expect(values(status).slice(1)).not.toContain('draft');
    }
  });

  it('lists the current status first, then only the moves the API accepts', () => {
    expect(values('draft')).toEqual(['draft', 'sent']);
    expect(values('sent')).toEqual(['sent', 'overdue', 'record-payment']);
    expect(values('overdue')).toEqual(['overdue', 'sent', 'record-payment']);
    expect(values('paid', 0)).toEqual(['paid']);
    expect(values('cancelled')).toEqual(['cancelled']);
  });

  it('never offers a raw paid status and only offers payment capture while a balance is due', () => {
    for (const status of ['draft', 'sent', 'overdue']) {
      expect(values(status).slice(1)).not.toContain('paid');
      expect(values(status).slice(1)).not.toContain('partial');
    }
    expect(values('sent', 0)).toEqual(['sent', 'overdue']);
    const capture = invoiceStatusMenuOptions({ status: 'sent', balanceDue: 100 }).find((option) => option.value === 'record-payment');
    expect(capture?.label).toBe('Record payment…');
  });
});
