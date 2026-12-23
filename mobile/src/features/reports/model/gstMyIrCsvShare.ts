import { gstMyIrSheetCsv, gstMyIrSheetCsvFilename, type GstMyIrSheetSummary } from '@ledgercraft/contracts';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { isShareSheetDismissal } from '@/utils/shareSheet';

export async function shareGstMyIrCsv(sheet: GstMyIrSheetSummary): Promise<void> {
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is not available on this device.');
  if (!FileSystem.cacheDirectory) throw new Error('Temporary file storage is unavailable.');
  const uri = `${FileSystem.cacheDirectory}${gstMyIrSheetCsvFilename(sheet)}`;
  await FileSystem.writeAsStringAsync(uri, gstMyIrSheetCsv(sheet), { encoding: FileSystem.EncodingType.UTF8 });
  try {
    await Sharing.shareAsync(uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: `Share GST boxes ${sheet.periodStart} to ${sheet.periodEnd}` });
  } catch (error) {
    if (!isShareSheetDismissal(error)) throw error;
  }
}
