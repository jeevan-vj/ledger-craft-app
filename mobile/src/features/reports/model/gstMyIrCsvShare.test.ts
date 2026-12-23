import type { GstMyIrSheetSummary } from '@ledgercraft/contracts';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { shareGstMyIrCsv } from './gstMyIrCsvShare';

jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', EncodingType: { UTF8: 'utf8' }, writeAsStringAsync: jest.fn() }));

const sheet = {
  periodStart: '2026-09-01', periodEnd: '2026-10-31', returnStatus: 'submitted', filed: true, superseded: false, irdReference: '=1+1', snapshotVersion: 'gst-ledger-v3',
  rounding: null, adjustments: [], priorPeriodCorrections: [], boxes: [{ box: '5', label: 'Total sales', status: 'ready', amount: '1234.56' }],
} as unknown as GstMyIrSheetSummary;
const uri = 'file:///cache/GST-myIR-2026-09-01-to-2026-10-31-filed.csv';

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
  jest.mocked(Sharing.shareAsync).mockResolvedValue(undefined);
});

it('writes the escaped CSV and shares it', async () => {
  await shareGstMyIrCsv(sheet);
  const [path, csv] = jest.mocked(FileSystem.writeAsStringAsync).mock.calls[0];
  expect(path).toBe(uri);
  expect(csv).toContain('"5","Total sales","1234.56"');
  expect(csv).toContain('"\'=1+1"');
  expect(Sharing.shareAsync).toHaveBeenCalledWith(uri, expect.objectContaining({ mimeType: 'text/csv' }));
});

it('treats closing the share sheet as a quiet dismissal but reports real failures', async () => {
  jest.mocked(Sharing.shareAsync).mockRejectedValueOnce({ code: 'ERR_SHARING_CANCELLED' });
  await expect(shareGstMyIrCsv(sheet)).resolves.toBeUndefined();
  jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('Disk full'));
  await expect(shareGstMyIrCsv(sheet)).rejects.toThrow('Disk full');
});

it('writes nothing when sharing is unavailable', async () => {
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(false);
  await expect(shareGstMyIrCsv(sheet)).rejects.toThrow('not available');
  expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
});
