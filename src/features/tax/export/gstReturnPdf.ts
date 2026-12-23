import { jsPDF } from 'jspdf';
import { GST_MYIR_NEEDS_CONFIRMATION, gstMyIrDisclosureRows, gstMyIrSheetSummary, type GstMyIrSavedReturn, type TaxReturnDto } from '@ledgercraft/contracts';
import type { TaxReturn } from '@/types/payment';
import { gstBox15Text } from '../gstReturnBoxRows';

function money(value: number | string): string {
  const text = String(value);
  const sign = text.startsWith('-') ? '-' : '';
  const [integer, fraction = ''] = (sign ? text.slice(1) : text).split('.');
  return `${sign}$${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.padEnd(2, '0')}`;
}
function date(value: string): string {
  return new Intl.DateTimeFormat('en-NZ', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(value));
}
export async function downloadGstReturnPdf(taxReturn: TaxReturn | TaxReturnDto): Promise<void> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const left = 18; let y = 22;
  const next = () => { if (y > 258) { pdf.addPage(); y = 22; } };
  const row = (label: string, value: string) => {
    next(); pdf.setFontSize(11); pdf.setFont('helvetica', 'normal'); pdf.text(label, left, y);
    pdf.setFont('helvetica', 'bold'); pdf.text(value, 192, y, { align: 'right' }); y += 9;
  };
  const heading = (title: string) => {
    next(); y += 2; pdf.setFont('helvetica', 'bold'); pdf.setFontSize(12); pdf.text(title, left, y); y += 8;
  };
  const wrappedRow = (label: string, amount: string) => {
    pdf.setFontSize(10); pdf.setFont('helvetica', 'normal');
    const lines = pdf.splitTextToSize(label, 138) as string[];
    // A long reason must not run off the page.
    if (y > 22 && y + 5 * lines.length > 268) { pdf.addPage(); y = 22; }
    pdf.text(lines, left, y);
    pdf.setFont('helvetica', 'bold'); pdf.text(amount, 192, y, { align: 'right' }); y += 5 * lines.length + 3;
  };
  const boxAmount = (box: string, value: string | null) => {
    if (value === null) return GST_MYIR_NEEDS_CONFIRMATION;
    return box === '15' ? gstBox15Text(value).replace(/^([\d.,-]+)/, (n) => money(n)) : money(value);
  };
  pdf.setTextColor(30, 41, 59); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(20);
  pdf.text('GST return filing copy', left, y); y += 10;
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10);
  pdf.text('GST preparation and externally recorded filing history', left, y); y += 8; pdf.line(left, y, 192, y); y += 10;
  pdf.setFontSize(11); row('Return period', `${date(taxReturn.periodStart)} – ${date(taxReturn.periodEnd)}`);
  row('Status', taxReturn.status === 'submitted' ? 'Recorded as filed' : 'Draft');
  const preparation = taxReturn.returnData?.preparation;
  if (preparation) {
    const basis = preparation.basis === 'payments' ? 'Payments' : preparation.basis === 'hybrid' ? 'Hybrid' : 'Invoice';
    row('Preparation basis', `${basis} basis · NZD`);
    if (preparation.dueDate) row('Confirmed due date', date(preparation.dueDate));
  }
  if (taxReturn.submittedAt) row('Filed date', date(taxReturn.submittedAt));
  if (taxReturn.irdReference) row('IRD confirmation reference', taxReturn.irdReference);
  const calculation = taxReturn.returnData?.gstCalculation;
  const sheet = gstMyIrSheetSummary(taxReturn as GstMyIrSavedReturn);
  if (sheet) {
    heading('GST return boxes (copy into myIR)');
    for (const { box, label, amount } of sheet.boxes) wrappedRow(`Box ${box}  ${label}`, boxAmount(box, amount));
    const disclosures = gstMyIrDisclosureRows(sheet);
    if (disclosures.length) heading('Rounding, adjustments and corrections');
    for (const { box, label, amount } of disclosures) wrappedRow(box ? `Included in Box ${box}: ${label}` : label, money(amount));
    heading('Ledger totals');
  }
  row('Total sales (including GST)', money(taxReturn.totalSales)); row('GST on sales', money(taxReturn.gstOnSales));
  row('All purchases including GST, including exempt', money(taxReturn.totalPurchases)); row('GST on purchases', money(taxReturn.gstOnPurchases));
  const net = String(taxReturn.netGst); row('Net GST position', `${money(net.replace(/^-/, ''))} ${net.startsWith('-') ? 'refund' : 'to pay'}`);
  if (calculation) {
    row('Calculation version', calculation.version);
    for (const [kind, count] of Object.entries(calculation.sourceCounts)) row(`Included ${kind}`, String(count));
    const notes = [...(calculation.mappingStatus === 'requires_confirmation' ? ['Mapping requires confirmation: missing myIR boxes are not zero.'] : []), ...calculation.warnings];
    for (const note of notes) {
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9);
      for (const line of pdf.splitTextToSize(note, 174) as string[]) { next(); pdf.text(line, left, y); y += 5; }
      y += 3;
    }
  }
  const reconciliation = taxReturn.returnData?.reconciliation;
  if (reconciliation) { row('Reconciliation', reconciliation.status.replace('_', ' ')); row('Unreconciled transactions', String(reconciliation.unreconciledTransactionCount)); row('Figures match books', reconciliation.figuresMatch ? 'Yes' : 'No'); }
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8);
  pdf.text('Preparation record only. File separately in myIR; this PDF does not submit a return to IRD.', left, Math.max(y + 8, 278));
  pdf.setProperties({ title: `GST return ${taxReturn.periodStart} to ${taxReturn.periodEnd}`, subject: 'GST return preparation and filing record', creator: 'EasyBizInvoice' });
  await pdf.save(`GST-Return-${taxReturn.periodStart}-to-${taxReturn.periodEnd}.pdf`, { returnPromise: true });
}
