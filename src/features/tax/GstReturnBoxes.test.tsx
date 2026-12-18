import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GstReturnBoxes } from './GstReturnBoxes';
import { gstReturnBoxRows } from './gstReturnBoxRows';

const dec2026 = { '5': '800.00', '6': '800.00', '7': '0.00', '8': '0.00', '9': '0.00', '10': '0.00', '11': '1150.00', '12': '150.00', '13': '0.00', '14': '150.00', '15': '-150.00' };

describe('GST return boxes', () => {
  it('lists boxes 5 to 15 with the IRD wording and the server figures', () => {
    const rows = gstReturnBoxRows(dec2026);
    expect(rows.map((row) => row.box)).toEqual(['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']);
    expect(rows.find((row) => row.box === '6')).toMatchObject({ value: '800.00', label: expect.stringMatching(/zero-rated/i) });
    expect(rows.find((row) => row.box === '11')?.label).toMatch(/tax invoic/i);
  });

  it('shows the zero-rated and claimable-purchase boxes a filer copies into myIR', () => {
    render(<GstReturnBoxes boxes={{ ...dec2026, '11': '115.00', '12': '15.00' }} />);
    const table = screen.getByRole('table', { name: /GST return boxes/i });
    expect(within(table).getByRole('row', { name: /^Box 6 .*800\.00/ })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /^Box 11 .*115\.00/ })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /^Box 15 .*150\.00 refund/ })).toBeInTheDocument();
  });

  it('never shows a missing box as zero', () => {
    render(<GstReturnBoxes boxes={{ '10': '15.00', '14': '0.00', '15': '15.00' }} />);
    expect(screen.getByRole('row', { name: /^Box 11 .*Needs review/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /^Box 15 .*15\.00 to pay/ })).toBeInTheDocument();
  });
});
