import { currencyForCountry, getDefaultTaxRate } from '@/utils/countryTaxDefaults';

export type GstRegistrationStatus = 'unknown' | 'registered' | 'not_registered';

export interface NewInvoiceDefaultsInput {
  country?: string | null;
  gstRegistrationStatus?: GstRegistrationStatus | null;
  defaultTaxRate?: number | null;
}

export interface NewInvoiceDefaults {
  currency: string;
  taxEnabled: boolean;
  taxRate: number;
}

export interface InvoiceDates {
  date: string;
  dueDate: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;

/** A missing or unknown registration is not registered. Only a registered business must classify a 0% sale. */
export function businessRequiresZeroRatedChoice(status: GstRegistrationStatus | null | undefined): boolean {
  return status === 'registered';
}

export function newInvoiceDefaults(profile: NewInvoiceDefaultsInput | null | undefined): NewInvoiceDefaults {
  const country = profile?.country?.trim() || 'New Zealand';
  const currency = currencyForCountry(country);
  if (profile?.gstRegistrationStatus !== 'registered') {
    return { currency, taxEnabled: false, taxRate: 0 };
  }
  const profileRate = typeof profile.defaultTaxRate === 'number' ? profile.defaultTaxRate : 0;
  const taxRate = profileRate > 0 ? profileRate : (getDefaultTaxRate(country) ?? 0);
  return { currency, taxEnabled: taxRate > 0, taxRate };
}

export function matchedCustomerId(
  customers: readonly { id: string }[],
  requestedId?: string | null,
): string | null {
  if (!requestedId) return null;
  return customers.some((customer) => customer.id === requestedId) ? requestedId : null;
}

export function customerStepError(input: { selectedId?: string | null; name: string; email: string }): string | null {
  if (input.selectedId) return null;
  if (input.name.trim().length < 2) return 'Enter the customer name.';
  const email = input.email.trim();
  if (email && !EMAIL_PATTERN.test(email)) return 'Enter a valid email or leave it blank.';
  return null;
}

export function parseMoneyInput(value: string): number | null {
  const trimmed = value.trim().replace(/,/g, '');
  if (!MONEY_PATTERN.test(trimmed)) return null;
  const amount = Number(trimmed);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.round(amount * 100) / 100;
}

function localIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function defaultInvoiceDates(now = new Date()): InvoiceDates {
  const due = new Date(now);
  due.setDate(due.getDate() + 30);
  return { date: localIsoDate(now), dueDate: localIsoDate(due) };
}
