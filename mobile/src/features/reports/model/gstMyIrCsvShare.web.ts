import { gstMyIrSheetCsv, gstMyIrSheetCsvFilename, type GstMyIrSheetSummary } from '@ledgercraft/contracts';

export async function shareGstMyIrCsv(sheet: GstMyIrSheetSummary): Promise<void> {
  const url = URL.createObjectURL(new Blob([gstMyIrSheetCsv(sheet)], { type: 'text/csv' }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = gstMyIrSheetCsvFilename(sheet);
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}
