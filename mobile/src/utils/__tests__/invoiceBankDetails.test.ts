import { describe, expect, it } from '@jest/globals';
import type { BusinessProfile, Invoice } from '@/types/invoice';
import { generateInvoiceHTML, quoteDocumentLabels } from '../invoiceTemplates';

const templates = ['classic', 'modern', 'minimal', 'executive', 'corporate', 'modernpro'] as const;

const invoice: Invoice = {
  id: 'invoice-1',
  invoiceNumber: 'INV-2026-0042',
  customerId: 'customer-1',
  customer: { id: 'customer-1', name: 'Harbour Studio', email: 'accounts@harbour.example' },
  date: '2026-10-01',
  dueDate: '2026-10-15',
  items: [{ id: 'line-1', description: 'Design services', quantity: 1, unit: 'service', rate: 100, total: 100, tax: 15 }],
  subtotal: 100,
  taxAmount: 15,
  total: 115,
  taxInclusive: false,
  status: 'sent',
  currency: 'NZD',
};

const profile: BusinessProfile = {
  id: 'profile-1',
  name: 'Kauri Studio',
  email: 'hello@kauri.example',
  userId: 'user-1',
  bankAccountName: 'Kauri Studio Limited',
  bankAccountNumber: '12-3456-0123456-00',
};

describe('mobile invoice bank payment details', () => {
  it.each(templates)('shows the account name and number on the %s template', (templateId) => {
    const html = generateInvoiceHTML(invoice, profile, templateId);
    expect(html).toContain('data-bank-payment-details="true"');
    expect(html).toContain('Payment details');
    expect(html).toContain('Account name:');
    expect(html).toContain('Kauri Studio Limited');
    expect(html).toContain('Account number:');
    expect(html).toContain('12-3456-0123456-00');
  });

  it.each(templates)('shows only the provided bank field on the %s template', (templateId) => {
    const html = generateInvoiceHTML(invoice, { ...profile, bankAccountName: '   ', bankAccountNumber: '12-3456-0123456-00' }, templateId);
    expect(html).toContain('data-bank-payment-details="true"');
    expect(html).not.toContain('Account name:');
    expect(html).toContain('Account number:');
  });

  it.each(templates)('omits the section on the %s template when no bank details are set', (templateId) => {
    for (const blank of [
      { bankAccountName: undefined, bankAccountNumber: undefined },
      { bankAccountName: null, bankAccountNumber: null },
      { bankAccountName: '  ', bankAccountNumber: '\n\t' },
    ]) {
      const html = generateInvoiceHTML(invoice, { ...profile, ...blank }, templateId);
      expect(html).not.toContain('data-bank-payment-details');
      expect(html).not.toContain('Account number:');
    }
    expect(generateInvoiceHTML(invoice, undefined, templateId)).not.toContain('data-bank-payment-details');
  });

  it.each(templates)('escapes HTML in bank details on the %s template', (templateId) => {
    const html = generateInvoiceHTML(invoice, {
      ...profile,
      bankAccountName: '<script>alert("x")</script> & Co\'s',
      bankAccountNumber: '12-<b>3456</b>',
    }, templateId);
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<b>3456</b>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co&#39;s');
    expect(html).toContain('12-&lt;b&gt;3456&lt;/b&gt;');
  });

  it('keeps bank payment details off quotes, matching the web templates', () => {
    for (const templateId of templates) {
      expect(generateInvoiceHTML(invoice, profile, templateId, quoteDocumentLabels('quote'))).not.toContain('data-bank-payment-details');
    }
  });
});
