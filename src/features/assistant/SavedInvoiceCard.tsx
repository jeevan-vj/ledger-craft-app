import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Link2, Send, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-NZ', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function dayText(value: string) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Shown after Save draft. Sending happens only from the confirmation step,
 * which names the recipient and the amount before the owner taps Send.
 */
export function SavedInvoiceCard({ invoiceId }: { invoiceId: string }) {
  const queryClient = useQueryClient();
  const invoice = useQuery({ queryKey: ['invoice', invoiceId], queryFn: () => invoicesApi.get(invoiceId), retry: false });
  const [confirming, setConfirming] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = invoice.data ?? null;
  const customerName = data?.customer?.name ?? 'the customer';
  const recipient = (email ?? data?.customer?.email ?? '').trim();
  const recipientValid = /^\S+@\S+\.\S+$/.test(recipient);
  const alreadySent = data ? data.status !== 'draft' : false;

  const send = async () => {
    if (!recipientValid || sending) return;
    setSending(true);
    setError(null);
    try {
      await invoicesApi.send(invoiceId, { to: [recipient] });
      setSentTo(recipient);
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ['invoice', invoiceId] });
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : 'The invoice was not sent.');
    } finally {
      setSending(false);
    }
  };

  const shareLink = async (mode: 'copy' | 'share') => {
    setError(null);
    try {
      const share = await invoicesApi.share(invoiceId, {});
      const url = `${window.location.origin}/shared/invoice/${share.shareToken}`;
      if (mode === 'share' && typeof navigator.share === 'function') {
        await navigator.share({ title: data ? `Invoice ${data.invoiceNumber}` : 'Invoice', url });
        setLinkNote('Shared.');
        return;
      }
      await navigator.clipboard.writeText(url);
      setLinkNote('Link copied. Anyone with the link can view this invoice.');
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') return;
      setError(caught instanceof Error && caught.message ? caught.message : 'Could not create a link.');
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5" aria-label="Saved invoice">
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-medium text-foreground">
            {!data ? 'Invoice saved as a draft' : alreadySent || sentTo ? `Invoice ${data.invoiceNumber} sent` : `Invoice ${data.invoiceNumber} saved as a draft`}
          </p>
          {data && (
            <p className="text-sm text-muted-foreground">
              {customerName} · {money(data.total, data.currency)} · due {dayText(data.dueDate)}
            </p>
          )}
        </div>
      </div>
      {invoice.isError && !data ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load this invoice. The draft is saved; you can find it under Invoices.{' '}
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => void invoice.refetch()}>Try again</button>
        </p>
      ) : null}

      {sentTo ? (
        <p role="status" className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Send className="h-4 w-4" aria-hidden="true" /> Sent to {sentTo}.
        </p>
      ) : null}
      {confirming && data && !sentTo ? (
        <div className="space-y-3 rounded-xl bg-muted/60 p-3" role="group" aria-label="Confirm sending">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">To</dt>
            <dd className="font-medium text-foreground">{customerName}</dd>
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="font-medium text-foreground">{money(data.total, data.currency)}</dd>
            <dt className="text-muted-foreground">Due</dt>
            <dd className="font-medium text-foreground">{dayText(data.dueDate)}</dd>
          </dl>
          <div className="space-y-1.5">
            <Label htmlFor={`send-to-${invoiceId}`}>Send to email</Label>
            <Input
              id={`send-to-${invoiceId}`}
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email ?? data.customer?.email ?? ''}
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
            <Link to={`/invoices/${invoiceId}`}>Open invoice</Link>
          </Button>
        </div>
      )}
      {linkNote && <p role="status" className="text-sm text-muted-foreground">{linkNote}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
