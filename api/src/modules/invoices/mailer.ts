import { apiError } from '../../http-error';

export type MailAttachment = { filename: string; bytes: Uint8Array };

export type InvoiceMail = {
  invoiceId: string;
  invoiceNumber: string;
  to: string[];
  subject?: string;
  html?: string;
  amountDue?: string;
  currency?: string;
  dueDate?: string | null;
  businessName?: string;
  publicUrl?: string;
  kind?: 'invoice' | 'quote' | 'reminder' | 'statement';
  /** Quote emails only: chooses the Quote or Estimate wording. */
  quoteKind?: 'quote' | 'estimate';
  /** Quote emails only: shown so the customer can call. */
  businessPhone?: string;
  /** Quote emails only: the PDF copy, when one could be made. */
  attachment?: MailAttachment;
  /** Resend Idempotency-Key. Manual sends pass a per-attempt key; scheduled jobs pass a deterministic one. */
  deliveryKey?: string;
  message?: string;
  /** Business email for customer replies. Omitted from the provider payload unless it is a plain address. */
  replyTo?: string;
};

export type GstReminderMail = {
  to: string;
  businessName: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  daysBefore: number;
  dueDateRequiresConfirmation: boolean;
  returnsUrl: string;
  settingsUrl: string;
  unsubscribeUrl: string;
  /** Resend Idempotency-Key. Stable per period, offset and recipient. */
  deliveryKey: string;
};

export type InvoiceMailer = {
  readonly availability?: 'available' | 'unavailable';
  sendInvoice(mail: InvoiceMail): Promise<void>;
  sendReminder?(mail: InvoiceMail): Promise<void>;
  /** Optional provider methods fail closed when the transport lacks support. */
  sendQuote?(mail: InvoiceMail): Promise<void>;
  sendStatement?(mail: InvoiceMail): Promise<void>;
  sendGstReminder?(mail: GstReminderMail): Promise<void>;
};

export function createLoggingInvoiceMailer(): InvoiceMailer {
  return {
    availability: 'available',
    async sendInvoice(mail) {
      console.info(JSON.stringify({ msg: 'invoice_email_queued', ...mail }));
    },
    async sendReminder(mail) {
      console.info(JSON.stringify({ msg: 'invoice_reminder_queued', ...mail }));
    },
  };
}

export function createUnavailableInvoiceMailer(): InvoiceMailer {
  const unavailable = async () => {
    throw apiError(503, 'EMAIL_UNAVAILABLE', 'Email delivery is unavailable. Download or share the invoice instead.');
  };
  return {
    availability: 'unavailable',
    sendInvoice: unavailable,
    sendReminder: unavailable,
    sendStatement: unavailable,
    sendGstReminder: async () => {
      throw apiError(503, 'EMAIL_UNAVAILABLE', 'Email delivery is unavailable. GST reminders are not being sent.');
    },
    sendQuote: async () => {
      throw apiError(503, 'EMAIL_UNAVAILABLE', 'Email delivery is unavailable. Share the quote link instead.');
    },
  };
}
