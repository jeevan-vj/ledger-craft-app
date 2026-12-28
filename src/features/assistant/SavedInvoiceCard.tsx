import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Link2, Send, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ledgerQueryKeys } from '@/features/app-data/useLedgerQueries';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { quotesApi, quoteShareUrl } from '@/features/quotes/api/quotesApi';
import { quoteQueryKeys } from '@/features/quotes/hooks/useQuotes';
import { EMAIL_PATTERN, dayText, errorText, moneyText } from './assistantFormat';

type SavedDocument = {
  number: string;
  status: string;
  customerName: string;
  email: string;
  total: number;
  currency: string;
  dueDate: string;
};

const DOCUMENTS = {
  invoice: {
    noun: 'Invoice',
    due: 'Due',
    href: (id: string) => `/invoices/${id}`,
    queryKey: (id: string) => ['invoice', id],
    listKey: ledgerQueryKeys.invoices,
    load: async (id: string): Promise<SavedDocument | null> => {
      const invoice = await invoicesApi.get(id);
      return invoice && {
        number: invoice.invoiceNumber, status: invoice.status, customerName: invoice.customer?.name ?? 'the customer',
        email: invoice.customer?.email ?? '', total: invoice.total, currency: invoice.currency, dueDate: invoice.dueDate,
      };
    },
    send: (id: string, to: string): Promise<unknown> => invoicesApi.send(id, { to: [to] }),
    link: async (id: string) => `${window.location.origin}/shared/invoice/${(await invoicesApi.share(id, {})).shareToken}`,
  },
  quote: {
    noun: 'Quote',
    due: 'Valid until',
    href: (id: string) => `/quotes/${id}`,
    queryKey: (id: string) => ['quotes', 'assistant', id],
    listKey: quoteQueryKeys.all,
    load: async (id: string): Promise<SavedDocument | null> => {
      const quote = await quotesApi.get(id);
      return quote && {
        number: quote.quoteNumber, status: quote.status, customerName: quote.customerName ?? 'the customer',
        email: quote.customerDetails?.email ?? '', total: quote.total, currency: quote.currency, dueDate: quote.expiryDate,
      };
    },
    send: (id: string, to: string, key: string): Promise<unknown> => quotesApi.send(id, { to: [to] }, key),
    link: async (id: string) => quoteShareUrl((await quotesApi.share(id)).shareToken),
  },
} as const;

function headline(noun: string, data: SavedDocument | null, sent: boolean, opened: boolean) {
  if (!data) return opened ? noun : `${noun} saved as a draft`;
  if (opened && !sent) return `${noun} ${data.number} · ${data.status.replace(/_/g, ' ')}`;
  return sent || data.status !== 'draft' ? `${noun} ${data.number} sent` : `${noun} ${data.number} saved as a draft`;
}

/**
 * Shown after Save draft, or when the owner asks to see one. Sending happens only from the
 * confirmation step, which names the recipient and the amount before the owner taps Send.
 */
export function SavedDocumentCard({ kind, id, opened = false }: { kind: 'invoice' | 'quote'; id: string; opened?: boolean }) {
  const document = DOCUMENTS[kind];
  const lower = document.noun.toLowerCase();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: document.queryKey(id), queryFn: () => document.load(id), retry: false });
  const [confirming, setConfirming] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One key per card: a retry after a lost response must not deliver twice.
  const attemptKey = useRef(crypto.randomUUID());
  const confirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The Send button is at the bottom of the panel, which can open below the message box.
    if (confirming) confirmRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [confirming]);
  const data = query.data ?? null;
  const customerName = data?.customerName ?? 'the customer';
  const recipient = (email ?? data?.email ?? '').trim();
  const recipientValid = EMAIL_PATTERN.test(recipient);
  const alreadySent = data ? data.status !== 'draft' : false;

  const send = async () => {
    if (!recipientValid || sending) return;
    setSending(true);
    setError(null);
    try {
      await document.send(id, recipient, attemptKey.current);
      setSentTo(recipient);
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: document.queryKey(id) });
      void queryClient.invalidateQueries({ queryKey: document.listKey });
    } catch (caught) {
      setError(errorText(caught, `The ${lower} was not sent.`));
    } finally {
      setSending(false);
    }
  };

  const shareLink = async (mode: 'copy' | 'share') => {
    setError(null);
    try {
      const url = await document.link(id);
      if (mode === 'share' && typeof navigator.share === 'function') {
        await navigator.share({ title: data ? `${document.noun} ${data.number}` : document.noun, url });
        setLinkNote('Shared.');
        return;
      }
      await navigator.clipboard.writeText(url);
      setLinkNote(`Link copied. Anyone with the link can view this ${lower}.`);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') return;
      setError(errorText(caught, 'Could not create a link.'));
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5" aria-label={opened ? document.noun : `Saved ${lower}`}>
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-medium text-foreground">
            {headline(document.noun, data, sentTo !== null, opened)}
          </p>
          {data && (
            <p className="text-sm text-muted-foreground">
              {customerName} · {moneyText(data.total, data.currency)} · {document.due.toLowerCase()} {dayText(data.dueDate)}
            </p>
          )}
        </div>
      </div>
      {query.isError && !data ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load this {lower}. {opened ? '' : 'The draft is saved. '}You can find it under {document.noun}s.{' '}
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => void query.refetch()}>Try again</button>
        </p>
      ) : null}

      {sentTo ? (
        <p role="status" className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Send className="h-4 w-4" aria-hidden="true" /> Sent to {sentTo}.
        </p>
      ) : null}
      {confirming && data && !sentTo ? (
        <div ref={confirmRef} className="scroll-mb-6 space-y-3 rounded-xl bg-muted/60 p-3" role="group" aria-label="Confirm sending">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">To</dt>
            <dd className="font-medium text-foreground">{customerName}</dd>
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="font-medium text-foreground">{moneyText(data.total, data.currency)}</dd>
            <dt className="text-muted-foreground">{document.due}</dt>
            <dd className="font-medium text-foreground">{dayText(data.dueDate)}</dd>
          </dl>
          <div className="space-y-1.5">
            <Label htmlFor={`send-to-${id}`}>Send to email</Label>
            <Input
              id={`send-to-${id}`}
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email ?? data.email}
              aria-invalid={recipient !== '' && !recipientValid}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!recipientValid || sending} onClick={() => void send()}>
              {sending ? 'Sending…' : `Send to ${customerName}`}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>Not now</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!alreadySent && !sentTo && data && (
            <Button type="button" onClick={() => setConfirming(true)}>
              <Send className="mr-2 h-4 w-4" aria-hidden="true" /> Review and send
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => void shareLink('copy')}>
            <Link2 className="mr-2 h-4 w-4" aria-hidden="true" /> Copy link
          </Button>
          {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
            <Button type="button" variant="outline" onClick={() => void shareLink('share')}>
              <Share2 className="mr-2 h-4 w-4" aria-hidden="true" /> Share
            </Button>
          )}
          <Button asChild variant="ghost">
            <Link to={document.href(id)}>Open {lower}</Link>
          </Button>
        </div>
      )}
      {linkNote && <p role="status" className="text-sm text-muted-foreground">{linkNote}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}

export function SavedInvoiceCard({ invoiceId, opened }: { invoiceId: string; opened?: boolean }) {
  return <SavedDocumentCard kind="invoice" id={invoiceId} opened={opened} />;
}
