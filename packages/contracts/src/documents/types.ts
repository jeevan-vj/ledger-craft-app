import type { InvoiceThemeInput } from './theme';

export type DocumentTemplateId = 'classic' | 'modern' | 'minimal' | 'executive' | 'corporate' | 'modernpro';

type OptionalText = string | null;

/** What a printed document needs from a business profile. */
export interface DocumentProfile {
  name: string;
  email: string;
  phone?: OptionalText;
  address?: OptionalText;
  city?: OptionalText;
  state?: OptionalText;
  zip?: OptionalText;
  country?: string;
  taxId?: OptionalText;
  logoUrl?: OptionalText;
  website?: OptionalText;
  gstRegistrationStatus?: 'unknown' | 'registered' | 'not_registered';
  gstRegisteredFrom?: OptionalText;
  defaultNotes?: OptionalText;
  defaultTerms?: OptionalText;
  bankAccountName?: OptionalText;
  bankAccountNumber?: OptionalText;
  theme?: InvoiceThemeInput;
}

/** What a printed document needs from an invoice, or a quote presented as one. */
export interface DocumentInvoice {
  invoiceNumber: string;
  customer?: {
    name: string;
    email: string;
    phone?: OptionalText;
    address?: OptionalText;
    city?: OptionalText;
    state?: OptionalText;
    zip?: OptionalText;
    country?: OptionalText;
  };
  date: string;
  dueDate: string;
  items: Array<{ id?: string; description: string; quantity: number; unit: string; rate: number; total: number }>;
  subtotal: number;
  taxAmount: number;
  discount?: number | null;
  additionalCharges?: number | null;
  additionalChargesList?: Array<{ name: string }>;
  additionalChargesTotal?: number;
  total: number;
  totalPaid?: number;
  balanceDue?: number;
  taxInclusive?: boolean;
  status: string;
  notes?: OptionalText;
  terms?: OptionalText;
  currency: string;
}
