import { GST_MYIR_BOXES, type GstCalculationSnapshot } from '@ledgercraft/contracts';

export type GstReturnBoxValues = Partial<GstCalculationSnapshot['myIrBoxes']>;

export type GstReturnBoxRow = { box: string; label: string; value: string | null };

/** GST101A box wording. Figures come only from the server's myIrBoxes; nothing is recalculated here. */
export function gstReturnBoxRows(boxes: GstReturnBoxValues): GstReturnBoxRow[] {
  return GST_MYIR_BOXES.map(([box, label]) => ({ box, label, value: boxes[box] ?? null }));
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
