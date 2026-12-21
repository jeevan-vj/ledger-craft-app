import { describe, expect, it } from '@jest/globals';
import { darkPalette, lightPalette } from '@/theme/tokens';
import { invoiceStatusActions, statusActionColors, statusInk } from '../statusUtils';

describe('status colors', () => {
  it('keeps sent status readable on dark and light canvases', () => {
    expect(statusInk('sent', darkPalette)).toBe('#9FE870');
    expect(statusInk('sent', lightPalette)).toBe('#315E13');
    expect(statusInk('sent', darkPalette)).not.toBe('#163300');
  });

  it('puts forest ink on lime actions in both appearances', () => {
    for (const colors of [darkPalette, lightPalette]) {
      const sent = statusActionColors('sent', colors);
      expect(sent.background).toBe('#9FE870');
      expect(sent.foreground).toBe('#163300');
    }
    expect(statusActionColors('paid', darkPalette)).toEqual({
      background: '#9FE870',
      foreground: '#163300',
    });
    expect(statusActionColors('paid', lightPalette).foreground).toBe('#FFFFFF');
    expect(statusActionColors('overdue', lightPalette).background).toBe(lightPalette.danger);
    expect(statusInk('draft', darkPalette)).toBe(darkPalette.textSecondary);
  });
});
describe('invoice status actions', () => {
  const values = (invoice: Parameters<typeof invoiceStatusActions>[0]) => invoiceStatusActions(invoice).map((option) => option.value);

  it('never offers draft once an invoice is posted', () => {
    for (const status of ['sent', 'overdue', 'paid', 'cancelled']) {
      expect(values({ status, balanceDue: 100 })).not.toContain('draft');
    }
  });

  it('offers only the status moves the API accepts', () => {
    expect(values({ status: 'draft', balanceDue: 100 })).toEqual(['sent']);
    expect(values({ status: 'sent', balanceDue: 100 })).toEqual(['overdue', 'paid']);
    expect(values({ status: 'overdue', balanceDue: 100 })).toEqual(['sent', 'paid']);
    expect(values({ status: 'paid', balanceDue: 0 })).toEqual([]);
    expect(values({ status: 'cancelled', balanceDue: 100 })).toEqual([]);
  });

  it('routes paid through payment capture and hides it when nothing is owed', () => {
    const paid = invoiceStatusActions({ status: 'sent', balanceDue: 100 }).find((option) => option.value === 'paid');
    expect(paid?.label).toBe('Record payment');
    expect(values({ status: 'sent', balanceDue: 0 })).toEqual(['overdue']);
  });
});
