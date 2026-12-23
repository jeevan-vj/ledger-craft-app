import { GST_MYIR_NEEDS_CONFIRMATION, formatNzGstNumber, gstMyIrDisclosureRows, gstMyIrSheetSummary, type TaxReturnDto } from '@ledgercraft/contracts';
import { formatMoney } from '@/utils/money';
/** Box 15 as myIR asks for it: a positive amount, then whether it is GST to pay or a refund. */
export function gstBoxAmountText(box: string, amount: string | null): string {
 if (amount === null) return GST_MYIR_NEEDS_CONFIRMATION;
 if (box !== '15') return formatMoney(amount);
 if (/^-?0+\.00$/.test(amount)) return `${formatMoney('0.00')} (nil return)`;
 return amount.startsWith('-') ? `${formatMoney(amount.slice(1))} refund` : `${formatMoney(amount)} to pay`;
}
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[value]!));
export function gstReturnRows(saved: TaxReturnDto): [string, string][] {
 const calculation = saved.returnData?.gstCalculation;
 const basis = calculation?.settings?.gstAccountingBasis ?? saved.returnData?.preparation?.basis;
 const rows: [string, string][] = [
  ['Period', `${saved.periodStart} to ${saved.periodEnd}`], ['Registered basis', basis ? basis[0].toUpperCase() + basis.slice(1) : 'Not recorded — review required'],
  ['Saved total sales (including GST)', formatMoney(saved.totalSales)], ['Saved total purchases', formatMoney(saved.totalPurchases)],
  ['Saved GST on sales', formatMoney(saved.gstOnSales)], ['Saved GST on purchases', formatMoney(saved.gstOnPurchases)], ['Saved net GST', formatMoney(saved.netGst)],
 ];
 if (calculation?.settings.taxId) rows.push(['GST No', formatNzGstNumber(calculation.settings.taxId)]);
 if (calculation?.settings.gstRegisteredFrom) rows.push(['GST registered from', calculation.settings.gstRegisteredFrom]);
 if (saved.returnData?.preparation?.dueDate) rows.push(['Due date', saved.returnData.preparation.dueDate]);
 if (saved.irdReference) rows.push(['External myIR confirmation', saved.irdReference]);
 const sheet = gstMyIrSheetSummary(saved);
 if (sheet) {
  for (const { box, label, amount } of sheet.boxes) rows.push([`myIR Box ${box}: ${label}`, gstBoxAmountText(box, amount)]);
  for (const { box, label, amount } of gstMyIrDisclosureRows(sheet)) rows.push([box ? `Included in Box ${box}: ${label}` : label, formatMoney(amount)]);
 }
 if (calculation?.warnings.length) for (const warning of calculation.warnings) rows.push(['Review warning', warning]);
 if (calculation?.fingerprint) rows.push(['Calculation fingerprint', calculation.fingerprint]);
 else rows.push(['Calculation audit', 'Legacy snapshot — review required']);
 if (calculation?.calculatedAt) rows.push(['Calculated at', calculation.calculatedAt]);
 return rows;
}
export function gstReturnTitle(saved: TaxReturnDto) { return saved.status === 'submitted' || saved.status === 'approved' ? 'GST filing record — filed externally' : 'Draft GST preparation — not filed'; }
export function buildGstReturnHtml(saved: TaxReturnDto): string {
 return `<!doctype html><html><head><meta charset="utf-8"><title>GST ${escape(saved.periodStart)}</title><style>@page{size:A4;margin:0}html{-webkit-text-size-adjust:100%}body{margin:0;padding:28px 32px;font-family:Arial,sans-serif;font-size:11.5px;line-height:1.3;color:#163300}h1{font-size:18px;line-height:1.2;margin:0 0 12px}table{width:100%;border-collapse:collapse}tr{break-inside:avoid;page-break-inside:avoid}td{padding:4px 6px;border-bottom:1px solid #ddd;overflow-wrap:anywhere;vertical-align:top}td:last-child{text-align:right}.note{font-size:10.5px;line-height:1.35;color:#555;margin-top:12px;break-inside:avoid;page-break-inside:avoid}</style></head><body><h1>${escape(gstReturnTitle(saved))}</h1><table>${gstReturnRows(saved).map(([label, value]) => `<tr><td>${escape(label)}</td><td>${escape(value)}</td></tr>`).join('')}</table><p class="note">EasyBizInvoice does not submit this return to IRD. File separately in myIR and retain the supporting books. This preparation is not tax advice or filing acceptance.</p></body></html>`;
}
