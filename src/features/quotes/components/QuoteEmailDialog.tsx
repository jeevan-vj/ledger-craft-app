import React, { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { quotesApi } from '../api/quotesApi';
import { parseEmailRecipients } from '../emailRecipients';
import { quoteNoun, type Quote } from '../types';

interface QuoteEmailDialogProps {
  quote: Quote;
  onClose: () => void;
  onSent: (to: string[]) => void;
}

/** Mount only while open, so each opening starts from the saved customer email. */
export function QuoteEmailDialog({ quote, onClose, onSent }: QuoteEmailDialogProps) {
  const noun = quoteNoun(quote.kind);
  const [to, setTo] = useState(quote.customerDetails?.email ?? '');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  // One key per opening: a retry after a lost response must not deliver twice.
  const attemptKey = useRef(crypto.randomUUID());

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;
    const recipients = parseEmailRecipients(to);
    if (recipients.error) {
      setError(recipients.error);
      return;
    }
    setError('');
    setSending(true);
    try {
      await quotesApi.send(quote.id, { to: recipients.to, message: message.trim() || undefined }, attemptKey.current);
      onSent(recipients.to);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The email was not sent. Try again.');
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>Email {noun.toLowerCase()} {quote.quoteNumber}</DialogTitle>
            <DialogDescription>
              The email includes the total, the valid until date, and a link to view, download, accept, or decline. Replies go to your business email.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="quote-email-to" className="text-sm font-medium">To</label>
            <Input
              id="quote-email-to"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              inputMode="email"
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'quote-email-error' : 'quote-email-hint'}
            />
            <p id="quote-email-hint" className="text-xs text-muted-foreground">Separate more than one address with a comma.</p>
          </div>
          <div className="space-y-2">
            <label htmlFor="quote-email-message" className="text-sm font-medium">Message (optional)</label>
            <Textarea
              id="quote-email-message"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={2000}
              rows={5}
            />
          </div>
          {error ? <p id="quote-email-error" role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={sending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={sending}>{sending ? 'Sending...' : `Send ${noun.toLowerCase()}`}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
