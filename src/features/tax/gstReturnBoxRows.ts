import type { GstCalculationSnapshot } from '@ledgercraft/contracts';

export type GstReturnBoxValues = Partial<GstCalculationSnapshot['myIrBoxes']>;

/** GST101A box wording. Figures come only from the server's myIrBoxes; nothing is recalculated here. */
export const GST_RETURN_BOX_LABELS = [
  ['5', 'Total sales and income, including GST and zero-rated supplies'],
  ['6', 'Zero-rated supplies included in Box 5'],
  ['7', 'Box 5 minus Box 6'],
  ['8', 'Box 7 × 3 ÷ 23'],
  ['9', 'Adjustments from your calculation sheet'],
  ['10', 'Total GST collected on sales and income'],
  ['11', 'Purchases and expenses, including GST, that meet tax invoicing requirements (excludes imported goods and exempt purchases)'],
  ['12', 'Box 11 × 3 ÷ 23'],
  ['13', 'Credit adjustments from your calculation sheet'],
  ['14', 'Total GST credit for purchases and expenses'],
  ['15', 'Difference between Box 10 and Box 14'],
] as const;

export type GstReturnBoxRow = { box: string; label: string; value: string | null };

export function gstReturnBoxRows(boxes: GstReturnBoxValues): GstReturnBoxRow[] {
  return GST_RETURN_BOX_LABELS.map(([box, label]) => ({ box, label, value: boxes[box] ?? null }));
}

/** Box 15 as myIR asks for it: a positive amount, then whether it is GST to pay or a refund. */
export function gstBox15Text(value: string): string {
  if (/^-?0\.00$/.test(value)) return '0.00 (nil return)';
  return value.startsWith('-') ? `${value.slice(1)} refund` : `${value} to pay`;
}

export function gstReturnBoxValueText(row: GstReturnBoxRow): string {
  if (row.value === null) return 'Needs review';
  return row.box === '15' ? gstBox15Text(row.value) : row.value;
}
