import { gstMyIrSheetCsv, gstMyIrSheetCsvFilename, type GstMyIrSheetSummary } from '@ledgercraft/contracts';

export function downloadGstMyIrCsv(sheet: GstMyIrSheetSummary): void {
  const url = URL.createObjectURL(new Blob([gstMyIrSheetCsv(sheet)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = gstMyIrSheetCsvFilename(sheet);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
