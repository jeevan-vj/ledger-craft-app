import { describe, expect, it } from 'vitest';
import { gstMyIrBoxSchema, gstMyIrCopyAllText, gstMyIrDisclosureRows, gstMyIrPlainAmount, gstMyIrSheetCsv, gstMyIrSheetCsvFilename, gstMyIrSheetSummary, type GstMyIrSavedReturn } from './index';

const boxes = { '5': '1234.56', '6': '0.00', '7': '1234.56', '8': '161.03', '9': '10.00', '10': '171.03', '11': '115.00', '12': '15.00', '13': '-4.50', '14': '10.50', '15': '160.53' };
type Adjustment = { kind: 'output' | 'input'; type?: string; amount: string; grossAdjustment?: string; reason: string; sourceReference: string };

function saved({ myIrBoxes = boxes as Record<string, string>, version = 'gst-ledger-v3', adjustments = [] as Adjustment[], corrections = [] as unknown[], ...rest } = {}): GstMyIrSavedReturn {
  return {
    id: 'return-1', periodStart: '2026-09-01', periodEnd: '2026-10-31', status: 'draft', irdReference: null,
    returnData: {
      gstCalculation: { version, period: { basis: 'invoice' }, myIrBoxes, ...(version === 'gst-ledger-v3' ? { rounding: { output: '0.01', input: '-0.02' }, roundingReviewRequired: false, priorPeriodCorrections: corrections } : {}) },
      gstReview: { adjustments },
    },
    ...rest,
  } as unknown as GstMyIrSavedReturn;
}
const sheet = (options?: Parameters<typeof saved>[0]) => gstMyIrSheetSummary(saved(options))!;

describe('GST myIR sheet summary', () => {
  it('lists Boxes 5 to 15 in myIR order with the saved amounts and keeps rounding outside them', () => {
    const value = sheet();
    expect(value.boxes.map((row) => row.box)).toEqual(['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']);
    expect(Object.fromEntries(value.boxes.map((row) => [row.box, row.amount]))).toEqual(boxes);
    expect(value.boxes[0].label).toBe('Total sales and income, including GST and zero-rated supplies');
    expect(value.rounding).toEqual({ output: '0.01', input: '-0.02', reviewRequired: false });
    expect(gstMyIrDisclosureRows(value).slice(0, 2)).toEqual([
      { box: null, label: expect.stringContaining('not included in Box 9'), amount: '0.01' },
      { box: null, label: expect.stringContaining('not included in Box 13'), amount: '-0.02' },
    ]);
  });

  it('marks an omitted box as needing confirmation, never as zero', () => {
    const value = sheet({ myIrBoxes: { '10': '15.00', '14': '0.00', '15': '15.00' } });
    expect(value.boxes[0]).toMatchObject({ box: '5', status: 'needs_confirmation', amount: null });
    expect(gstMyIrCopyAllText(value).split('\n')[0]).toBe('Box 5: Needs confirmation');
    expect(gstMyIrSheetCsv(value)).toMatch(/^"5","[^"]+","Needs confirmation"$/m);
    expect(gstMyIrBoxSchema.safeParse({ box: '5', label: 'x', status: 'needs_confirmation', amount: '0.00' }).success).toBe(false);
  });

  it('formats a v2 snapshot without inventing a rounding line', () => {
    expect(sheet({ version: 'gst-ledger-v2' })).toMatchObject({ snapshotVersion: 'gst-ledger-v2', rounding: null, priorPeriodCorrections: [] });
  });

  it('has no sheet without a saved snapshot', () => {
    expect(gstMyIrSheetSummary({ ...saved(), returnData: null })).toBeNull();
  });

  it('puts typed adjustments and corrections under Box 9 or Box 13', () => {
    const rows = gstMyIrDisclosureRows(sheet({
      adjustments: [
        { kind: 'output', type: 'private_use_output', amount: '10.00', reason: 'Van', sourceReference: 'PU-1' },
        { kind: 'input', type: 'entertainment', amount: '-4.50', reason: 'Dinner', sourceReference: 'ENT-1' },
      ],
      corrections: [{ id: 'c', kind: 'input', amount: '3.00', originalPeriodStart: '2026-07-01', originalPeriodEnd: '2026-08-31', reason: 'Missed bill' }],
    })).slice(2);
    expect(rows).toEqual([
      { box: '9', label: 'Private use adjustment (GST): Van [PU-1]', amount: '10.00' },
      { box: '13', label: 'Entertainment adjustment (GST): Dinner [ENT-1]', amount: '-4.50' },
      { box: '13', label: 'Prior-period correction for 2026-07-01 to 2026-08-31: Missed bill', amount: '3.00' },
    ]);
  });
});

describe('GST myIR copy text', () => {
  it('copies plain decimals', () => {
    expect(gstMyIrPlainAmount('1234567.80')).toBe('1234567.80');
    expect(gstMyIrPlainAmount('-0.00')).toBe('0.00');
    expect(gstMyIrPlainAmount('-150.00')).toBe('-150.00');
    expect(() => gstMyIrPlainAmount('$1,234.56')).toThrow();
    expect(gstMyIrCopyAllText(sheet()).split('\n')).toEqual(Object.entries(boxes).map(([box, amount]) => `Box ${box}: ${amount}`));
  });
});

describe('GST myIR CSV', () => {
  it('has box number, label and amount columns with exact amounts', () => {
    const lines = gstMyIrSheetCsv(sheet()).split('\n');
    expect(lines[0]).toBe('"Box","Label","Amount"');
    expect(lines[1]).toBe('"5","Total sales and income, including GST and zero-rated supplies","1234.56"');
    expect(lines[9]).toBe('"13","Credit adjustments from your calculation sheet","-4.50"');
    expect(lines).toContain('"Status","Draft - not filed"');
  });

  it.each([['='], ['+'], ['-'], ['@'], ['  ='], ['\t='], ['\t']])('neutralises a reference starting with %j', (prefix) => {
    const csv = gstMyIrSheetCsv(gstMyIrSheetSummary(saved({ irdReference: `${prefix}HYPERLINK("x")` } as never))!);
    expect(csv).toContain(`"myIR confirmation reference","'${prefix}HYPERLINK(""x"")"`);
  });

  it('keeps a formula inside an adjustment reason as quoted text', () => {
    const csv = gstMyIrSheetCsv(sheet({ adjustments: [{ kind: 'output', type: 'other', amount: '1.00', reason: '=1+1","x', sourceReference: '@ref' }] }));
    expect(csv).toContain('"Included in Box 9","Other adjustment (GST): =1+1"",""x [@ref]","1.00"');
    expect(csv).not.toMatch(/(^|,)"?[=+@]/m);
  });

  it('names filed and draft files apart', () => {
    expect(gstMyIrSheetCsvFilename(sheet())).toBe('GST-myIR-2026-09-01-to-2026-10-31-draft.csv');
    expect(gstMyIrSheetCsvFilename({ ...sheet(), filed: true })).toBe('GST-myIR-2026-09-01-to-2026-10-31-filed.csv');
  });
});
