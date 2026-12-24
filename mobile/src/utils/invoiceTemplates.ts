/** The document templates are shared with the server PDF, so they live in the contracts package. */
export {
  formatInvoiceDate,
  generateInvoiceHTML,
  getTemplateHTML,
  invoiceAmountDue,
  invoiceDocumentLabels,
  quoteDocumentLabels,
  type DocumentLabels,
} from '@ledgercraft/contracts';
