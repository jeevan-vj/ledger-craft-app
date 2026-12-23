import { gstMyIrSheetSchema, type GstMyIrSheet } from '@ledgercraft/contracts';
import { readApiFailure } from '@/lib/api/readApiError';

export const gstMyIrSheetApi = {
  async sheet(taxReturnId: string): Promise<GstMyIrSheet> {
    const response = await fetch(`/api/tax-returns/${encodeURIComponent(taxReturnId)}/myir-sheet`, { credentials: 'include' });
    if (!response.ok) throw new Error((await readApiFailure(response)).message);
    return gstMyIrSheetSchema.parse(await response.json()) as GstMyIrSheet;
  },
};
