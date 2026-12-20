import { computeInvoiceTotals } from '../../../../api/src/modules/invoices/totals';
import {
  buildInvoiceDraftFromLines,
  draftLineFromItem,
  emptyDraftLine,
  invoiceLinesError,
  parseLineNumber,
  previewInvoiceLines,
  priceLineItems,
  taxCodedLineItems,
  type DraftLine,
} from './invoiceLinesModel';
import type { LineItem } from '@/types/invoice';

const dates = { date: '2026-01-15', dueDate: '2026-02-14' };

const line = (overrides: Partial<DraftLine> = {}): DraftLine => ({
  key: 'l1',
  description: 'Logo design',
  quantity: '1',
  rate: '80',
  unit: 'each',
  itemId: null,
  ...overrides,
});

describe('invoice lines from items', () => {
  it('fills a line from a catalogue item with its name, sale price and unit', () => {
    expect(draftLineFromItem({ id: 'i1', name: 'Gutter clean', salePrice: '120.5', unit: 'hour' }, 'k1')).toEqual({
      key: 'k1',
      description: 'Gutter clean',
      quantity: '1',
      rate: '120.50',
      unit: 'hour',
      itemId: 'i1',
    });
    expect(draftLineFromItem({ id: 'i2', name: 'Call-out', salePrice: null, unit: '' }, 'k2')).toMatchObject({
      rate: '',
      unit: 'each',
    });
  });

  it('starts a one-off line empty and unlinked', () => {
    expect(emptyDraftLine('k3')).toEqual({ key: 'k3', description: '', quantity: '1', rate: '', unit: 'each', itemId: null });
  });

  it('asks for at least one complete line before review', () => {
    expect(invoiceLinesError([])).toBe('Add an item to charge for.');
    expect(invoiceLinesError([line({ description: ' ' })])).toBe('Each line needs a description.');
    expect(invoiceLinesError([line({ quantity: '0' })])).toBe('Enter a quantity above zero on each line.');
    expect(invoiceLinesError([line({ quantity: 'two' })])).toBe('Enter a quantity above zero on each line.');
    expect(invoiceLinesError([line({ rate: '' })])).toBe('Enter a price on each line.');
    expect(invoiceLinesError([line({ rate: '-5' })])).toBe('Enter a price on each line.');
    expect(invoiceLinesError([line({ rate: '0' })])).toBe('The invoice total must be more than zero.');
    expect(invoiceLinesError([line(), line({ key: 'l2', rate: '0' })])).toBeNull();
  });
});

describe('invoice line totals', () => {
  it('prices several lines with the API totals helper, GST added on top', () => {
    const lines = [
      line({ description: 'Gutter clean', quantity: '2', rate: '120.50' }),
      line({ key: 'l2', description: 'Call-out', quantity: '1', rate: '10.10' }),
    ];
    const preview = previewInvoiceLines(lines, true, 15);
    const server = computeInvoiceTotals(
      {
        items: [
          { description: 'Gutter clean', quantity: '2', rate: '120.50' },
          { description: 'Call-out', quantity: '1', rate: '10.10' },
        ],
        taxInclusive: false,
        taxRate: '15',
      },
      '15',
    );

    expect(preview).toEqual({
      subtotal: Number(server.subtotal),
      taxAmount: Number(server.taxAmount),
      total: Number(server.total),
      lineTotals: [241, 10.1],
    });
    expect(preview).toMatchObject({ subtotal: 251.1, taxAmount: 37.67, total: 288.77 });
  });

  it('adds no GST when the business does not charge it', () => {
    expect(previewInvoiceLines([line({ quantity: '3', rate: '20' })], false, 0)).toEqual({
      subtotal: 60,
      taxAmount: 0,
      total: 60,
      lineTotals: [60],
    });
  });

  it('shows zero while a line is still being typed', () => {
    expect(previewInvoiceLines([line({ rate: '' })], true, 15)).toMatchObject({ subtotal: 0, total: 0, lineTotals: [0] });
  });
});

describe('invoice draft from lines', () => {
  it('saves every line with its quantity, unit and explicit GST rate', () => {
    const draft = buildInvoiceDraftFromLines({
      invoiceNumber: 'INV-2026-0004',
      customerId: 'c1',
      lines: [
        line({ description: ' Gutter clean ', quantity: '2', rate: '120.50', unit: 'hour', itemId: 'i1' }),
        line({ key: 'l2', description: 'Call-out', quantity: '1', rate: '10.10' }),
      ],
      currency: 'NZD',
      taxEnabled: true,
      taxRate: 15,
      notes: 'Thanks',
      terms: null,
      dates,
    });

    expect(draft.invoice).toEqual(expect.objectContaining({
      invoiceNumber: 'INV-2026-0004',
      customerId: 'c1',
      subtotal: 251.1,
      taxAmount: 37.67,
      total: 288.77,
      currency: 'NZD',
      status: 'draft',
      notes: 'Thanks',
      terms: '',
      date: '2026-01-15',
      dueDate: '2026-02-14',
    }));
    // An explicit line rate keeps a 15% line at 15%. The old derived invoice rate
    // turned 1.52 GST on 10.10 into 15.05%, which the server rejects as standard_15.
    expect(draft.lineItems).toEqual([
      {
        id: '1',
        description: 'Gutter clean',
        quantity: 2,
        unit: 'hour',
        rate: 120.5,
        total: 241,
        taxCode: 'standard_15',
        taxes: [{ id: 'default', name: 'Tax', rate: 15 }],
      },
      {
        id: '2',
        description: 'Call-out',
        quantity: 1,
        unit: 'each',
        rate: 10.1,
        total: 10.1,
        taxCode: 'standard_15',
        taxes: [{ id: 'default', name: 'Tax', rate: 15 }],
      },
    ]);
  });

  it('marks every line zero-rated or exempt when GST is off and a code is chosen', () => {
    const draft = buildInvoiceDraftFromLines({
      invoiceNumber: 'INV-1',
      customerId: 'c1',
      lines: [line()],
      currency: 'NZD',
      taxEnabled: false,
      taxRate: 0,
      salesTaxCode: 'zero_rated',
      dates,
    });
    expect(draft.invoice).toEqual(expect.objectContaining({ subtotal: 80, taxAmount: 0, total: 80 }));
    expect(draft.lineItems[0]).toEqual(expect.objectContaining({ taxCode: 'zero_rated', taxes: [] }));
  });
});

describe('editing a saved invoice', () => {
  const saved = (overrides: Partial<LineItem> = {}): LineItem => ({
    id: '1', description: 'Call-out', quantity: 1, unit: 'each', rate: 10.1, total: 10.1, ...overrides,
  });
  const gst15 = { taxEnabled: true, taxRate: 15, zeroRatedChoice: null } as const;

  it('prices edited lines with the API helper instead of unrounded floats', () => {
    // 3 × 0.1 is 0.30000000000000004 in floats; GST at 15% on 10.10 is 1.515.
    const preview = priceLineItems([saved(), saved({ id: '2', description: 'Washer', quantity: 3, rate: 0.1, total: 0 })], true, 15);
    expect(preview).toMatchObject({ subtotal: 10.4, taxAmount: 1.56, total: 11.96, lineTotals: [10.1, 0.3] });
  });

  it('keeps a unit price with more than two decimals', () => {
    expect(priceLineItems([saved({ quantity: 1000, rate: 0.125 })], false, 0)).toMatchObject({ subtotal: 125, total: 125, lineTotals: [125] });
  });

  it('applies line discounts the way the server does', () => {
    const preview = priceLineItems([saved({ rate: 100, discountType: 'percent', discountValue: 10 })], true, 15);
    expect(preview).toMatchObject({ subtotal: 90, taxAmount: 13.5, total: 103.5, lineTotals: [90] });
    expect(taxCodedLineItems([saved({ rate: 100, discountType: 'percent', discountValue: 10 })], gst15)[0]).toEqual(
      expect.objectContaining({ total: 90, discountType: 'percent', discountValue: 10 }),
    );
  });

  it('reports an invalid discount instead of throwing', () => {
    expect(priceLineItems([saved({ rate: 100, discountType: 'percent', discountValue: 150 })], true, 15)).toMatchObject({
      total: 0,
      error: 'Line discount is invalid',
    });
  });

  it('keeps a tax rate set on one line, and uses the invoice rate on the rest', () => {
    const lines = [
      saved({ rate: 100, taxes: [{ id: 'line-tax', name: 'Tax', rate: 0 }] }),
      saved({ id: '2', rate: 100 }),
    ];
    expect(priceLineItems(lines, true, 15)).toMatchObject({ subtotal: 200, taxAmount: 15, total: 215 });
    const coded = taxCodedLineItems(lines, gst15);
    expect(coded[0]).toEqual(expect.objectContaining({ taxes: [{ id: 'line-tax', name: 'Tax', rate: 0 }] }));
    expect(coded[0].taxCode).toBeUndefined();
    expect(coded[1]).toEqual(expect.objectContaining({ taxCode: 'standard_15', taxes: [{ id: 'default', name: 'Tax', rate: 15 }] }));
  });

  it('keeps the stored 15% GST of a saved line whatever the invoice rate guess is', () => {
    // A saved 0.10 line with 0.02 GST makes the editor guess 20%.
    const line = saved({ rate: 0.1, taxes: [{ id: 'default', name: 'Tax', rate: 15 }], taxCode: 'standard_15' });
    expect(taxCodedLineItems([line], { taxEnabled: true, taxRate: 20, zeroRatedChoice: null })[0]).toEqual(
      expect.objectContaining({ taxCode: 'standard_15', taxes: [{ id: 'default', name: 'Tax', rate: 15 }] }),
    );
  });

  it('sends each edited line its own GST rate and code', () => {
    expect(taxCodedLineItems([saved()], gst15)).toEqual([
      expect.objectContaining({ total: 10.1, taxCode: 'standard_15', taxes: [{ id: 'default', name: 'Tax', rate: 15 }] }),
    ]);
    expect(taxCodedLineItems([saved()], { taxEnabled: true, taxRate: 10, zeroRatedChoice: null })[0]).toEqual(
      expect.objectContaining({ taxes: [{ id: 'default', name: 'Tax', rate: 10 }] }),
    );
    expect(taxCodedLineItems([saved()], { taxEnabled: true, taxRate: 10, zeroRatedChoice: null })[0].taxCode).toBeUndefined();
    expect(taxCodedLineItems([saved({ taxes: [{ id: 'x', name: 'Tax', rate: 15 }] })], { taxEnabled: false, taxRate: 0, zeroRatedChoice: 'exempt' })[0]).toEqual(
      expect.objectContaining({ taxCode: 'exempt', taxes: [] }),
    );
    expect(taxCodedLineItems([saved()], { taxEnabled: false, taxRate: 0, zeroRatedChoice: null })[0]).toEqual(
      expect.objectContaining({ taxes: [] }),
    );
  });

  it('drops blank lines before saving', () => {
    const coded = taxCodedLineItems([saved(), saved({ id: '2', description: '  ', rate: 0, total: 0 })], gst15);
    expect(coded).toHaveLength(1);
    expect(coded[0].description).toBe('Call-out');
  });
});

describe('typed numbers', () => {
  it('reads a decimal comma as a decimal point and a thousands comma as grouping', () => {
    expect(parseLineNumber('1,5')).toBe('1.5');
    expect(parseLineNumber('12,50')).toBe('12.50');
    expect(parseLineNumber('1,000')).toBe('1000');
    expect(parseLineNumber('1,200.50')).toBe('1200.50');
    expect(parseLineNumber(' 2 ')).toBe('2');
    expect(previewInvoiceLines([line({ quantity: '1,5', rate: '12,50' })], false, 0)).toMatchObject({ total: 18.75 });
  });
});
