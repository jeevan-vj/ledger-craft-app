import { apiError } from '../../http-error';
import { createUnavailableInvoiceMailer, type GstReminderMail, type InvoiceMail, type InvoiceMailer, type MailAttachment } from './mailer';

type ResendOptions = {
  apiKey?: string;
  from?: string;
  fetchImpl?: typeof fetch;
};

type ResendEnv = { RESEND_API_KEY?: string; RESEND_FROM?: string };

function presentMoney(value = '0', currency = 'NZD'): string {
  const [wholeRaw, fractionRaw = ''] = value.split('.');
  const negative = wholeRaw.startsWith('-');
  const digits = negative ? wholeRaw.slice(1) : wholeRaw;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency} ${negative ? '-' : ''}${grouped}.${(fractionRaw + '00').slice(0, 2)}`;
}

function presentDate(value?: string | null): string | null {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Pacific/Auckland' })
    .format(new Date(Date.UTC(year, month - 1, day)));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

const REPLY_TO_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;

/** Only a single plain address is forwarded, so profile text cannot add headers or recipients. */
export function replyToAddress(value?: string | null): string | undefined {
  const address = value?.trim();
  return address && address.length <= 254 && REPLY_TO_PATTERN.test(address) ? address : undefined;
}

function quoteLabel(mail: InvoiceMail): string {
  return mail.quoteKind === 'estimate' ? 'Estimate' : 'Quote';
}

function quoteContent(mail: InvoiceMail) {
  const label = quoteLabel(mail);
  const businessName = mail.businessName ?? 'EasyBizInvoice';
  const validUntil = presentDate(mail.dueDate);
  const phone = mail.businessPhone?.trim();
  const contact = [
    replyToAddress(mail.replyTo) ? 'reply to this email' : null,
    phone ? `call ${phone}` : null,
  ].filter(Boolean).join(' or ');
  const intro = [`${label} ${mail.invoiceNumber} from ${businessName}`, mail.message].filter((line): line is string => Boolean(line));
  const details = [
    `Total: ${presentMoney(mail.amountDue, mail.currency)}`,
    validUntil ? `Valid until: ${validUntil}` : null,
  ].filter((line): line is string => line !== null);
  const linkLabel = `View and respond to this ${label.toLowerCase()}`;
  const attached = mail.attachment ? 'A PDF copy is attached.' : null;
  const question = contact ? `Questions? You can ${contact}.` : null;
  const paragraph = (value: string) => `<p>${escapeHtml(value).replace(/\r?\n/g, '<br>')}</p>`;
  return {
    text: [...intro, details.join('\n'), mail.publicUrl ? `${linkLabel}: ${mail.publicUrl}` : null, attached, question]
      .filter(Boolean).join('\n\n'),
    html: [
      ...intro.map(paragraph),
      paragraph(details.join('\n')),
      mail.publicUrl ? `<p><a href="${escapeHtml(mail.publicUrl)}">${escapeHtml(linkLabel)}</a></p>` : '',
      attached ? paragraph(attached) : '',
      question ? paragraph(question) : '',
    ].join(''),
  };
}

function content(mail: InvoiceMail) {
  if (mail.kind === 'quote') return quoteContent(mail);
  const label = mail.kind === 'statement' ? 'Customer statement' : mail.kind === 'reminder' ? 'Payment reminder for invoice' : 'Invoice';
  const amount = presentMoney(mail.amountDue, mail.currency);
  const date = presentDate(mail.dueDate);
  const lines = [
    `${label} ${mail.invoiceNumber} from ${mail.businessName ?? 'EasyBizInvoice'}`,
    mail.message ?? null,
    `Amount due: ${amount}`,
    date ? `Due date: ${date}` : null,
    mail.publicUrl ? `View online: ${mail.publicUrl}` : null,
  ].filter((line): line is string => Boolean(line));
  return { text: lines.join('\n'), html: `<p>${lines.map(escapeHtml).join('<br>')}</p>` };
}

function gstReminderContent(mail: GstReminderMail) {
  const due = presentDate(mail.dueDate) ?? mail.dueDate;
  const when = mail.daysBefore === 1 ? 'tomorrow' : `in ${mail.daysBefore} days`;
  const lines = [
    `The GST return for ${mail.businessName} is due ${when}, on ${due}.`,
    `GST period: ${presentDate(mail.periodStart)} to ${presentDate(mail.periodEnd)}.`,
    'This period is not recorded as filed in EasyBizInvoice. EasyBizInvoice does not file with IRD. File and pay in myIR, then record the confirmation reference.',
    mail.dueDateRequiresConfirmation
      ? 'This due date is outside the published holiday calendar we use, so please confirm the due date in myIR.'
      : null,
  ].filter((line): line is string => line !== null);
  const links = [
    ['Open GST returns', mail.returnsUrl],
    ['GST reminder settings', mail.settingsUrl],
    ['Unsubscribe from GST reminders for this company', mail.unsubscribeUrl],
  ] as const;
  return {
    subject: `GST return due ${when} for ${mail.businessName.replace(/[\r\n]+/g, ' ')}`,
    text: [...lines, ...links.map(([label, url]) => `${label}: ${url}`)].join('\n\n'),
    html: [...lines.map((line) => `<p>${escapeHtml(line)}</p>`), ...links.map(([label, url]) => `<p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`)].join(''),
  };
}

type Delivery = { to: string[]; subject: string; text: string; html: string; deliveryKey: string; replyTo?: string; attachment?: MailAttachment };

export function createResendInvoiceMailer(opts: ResendOptions = {}): InvoiceMailer {
  const apiKey = opts.apiKey ?? process.env.RESEND_API_KEY;
  const from = opts.from ?? process.env.RESEND_FROM;
  const fetchImpl = opts.fetchImpl ?? fetch;

  async function deliver(mail: Delivery) {
    if (!apiKey?.trim() || !from?.trim() || apiKey === 'your_resend_api_key') {
      throw apiError(503, 'EMAIL_UNAVAILABLE', 'Email is not configured');
    }
    let response: Response;
    try {
      response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': mail.deliveryKey,
        },
        body: JSON.stringify({
          from,
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
          ...(mail.attachment ? { attachments: [{ filename: mail.attachment.filename, content: Buffer.from(mail.attachment.bytes).toString('base64') }] } : {}),
        }),
      });
    } catch {
      throw apiError(502, 'email_failed', 'Failed to send email');
    }
    if (!response.ok) {
      throw apiError(502, 'email_failed', 'Failed to send email');
    }
    const accepted: unknown = await response.json().catch(() => null);
    if (!accepted || typeof accepted !== 'object' || !('id' in accepted)
      || typeof accepted.id !== 'string' || !accepted.id.trim()) {
      throw apiError(502, 'email_failed', 'Failed to send email');
    }
  }

  async function post(mail: InvoiceMail, fallbackSubject: string) {
    await deliver({
      to: mail.to,
      subject: mail.subject ?? fallbackSubject,
      ...content(mail),
      deliveryKey: mail.deliveryKey ?? `${mail.kind ?? 'invoice'}/${mail.invoiceId}`,
      replyTo: replyToAddress(mail.replyTo),
      attachment: mail.attachment,
    });
  }

  return {
    availability: 'available',
    async sendInvoice(mail: InvoiceMail) {
      await post(mail, `Invoice ${mail.invoiceNumber}`);
    },
    async sendReminder(mail: InvoiceMail) {
      await post({ ...mail, kind: 'reminder' }, `Payment reminder for invoice ${mail.invoiceNumber}`);
    },
    async sendStatement(mail: InvoiceMail) {
      await post({ ...mail, kind: 'statement' }, `Statement ${mail.invoiceNumber}`);
    },
    async sendQuote(mail: InvoiceMail) {
      await post({ ...mail, kind: 'quote' }, `${quoteLabel(mail)} ${mail.invoiceNumber}${mail.businessName ? ` from ${mail.businessName.replace(/[\r\n]+/g, ' ')}` : ''}`);
    },
    async sendGstReminder(mail: GstReminderMail) {
      await deliver({ to: [mail.to], ...gstReminderContent(mail), deliveryKey: mail.deliveryKey });
    },
  };
}

export function createInvoiceMailerFromEnv(env: ResendEnv, options: { fetchImpl?: typeof fetch } = {}): InvoiceMailer {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM?.trim();
  if (!apiKey || apiKey === 'your_resend_api_key' || !from) return createUnavailableInvoiceMailer();
  return createResendInvoiceMailer({ apiKey, from, fetchImpl: options.fetchImpl });
}

export function createRuntimeInvoiceMailer(): InvoiceMailer {
  return createInvoiceMailerFromEnv({
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM: process.env.RESEND_FROM,
  });
}
