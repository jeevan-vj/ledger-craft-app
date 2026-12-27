import type { QuoteRequestDto } from '@ledgercraft/contracts';
import type { Invoice, LineItem } from '@/types';

function line(id: string, description: string, quantity: number): LineItem {
  return { id, description, quantity, unit: 'each', rate: 0, rateUnit: 'each', total: 0, taxCode: 'standard_15' };
}

/** Starting values for the quote form. Prices stay at zero for the owner to fill in. */
export function requestDraft(request: QuoteRequestDto, customerId: string | null, currency: string): Partial<Invoice> {
  return {
    customerId: customerId ?? '',
    currency,
    items: request.items.length > 0
      ? request.items.map((item, index) => line(String(index + 1), item.description, Number(item.quantity)))
      : [line('1', '', 1)],
  };
}
