import { useState, type FormEvent } from 'react';
import type { QuoteRequestSourceDto } from '@ledgercraft/contracts';
import { Copy } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/StableAuthContext';
import { useToast } from '@/hooks/use-toast';
import {
  useCreateQuoteRequestSource,
  useQuoteRequestSourcesQuery,
  useRevokeQuoteRequestSource,
} from '../hooks/useQuoteRequests';

const day = new Intl.DateTimeFormat('en-NZ', { dateStyle: 'medium' });

function example(url: string): string {
  return `curl -X POST '${url}' \\
  -H 'Authorization: Bearer YOUR_KEY' \\
  -H 'Content-Type: application/json' \\
  -d '{
    "requestId": "web-1042",
    "name": "Sam Lee",
    "email": "sam@example.com",
    "phone": "021 000 0000",
    "message": "Need a quote to paint two bedrooms",
    "items": [{ "description": "Paint bedroom", "quantity": 2 }]
  }'`;
}

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const { toast } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: `${label} copied` });
    } catch {
      toast({ title: 'Could not copy', description: 'Select the text and copy it yourself.', variant: 'destructive' });
    }
  };
  return (
    <div className="space-y-2">
      <label className="text-sm font-medium" htmlFor={id}>{label}</label>
      <div className="flex gap-2">
        <Input id={id} readOnly value={value} className="font-mono text-sm" onFocus={(event) => event.target.select()} />
        <Button type="button" variant="outline" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
          <Copy className="h-4 w-4 sm:mr-2" aria-hidden="true" />
          <span className="hidden sm:inline">Copy</span>
        </Button>
      </div>
    </div>
  );
}

export function QuoteRequestSourcesPanel() {
  const { toast } = useToast();
  const { me } = useAuth();
  const canManage = me?.permissions.includes('settings.write') === true;
  const query = useQuoteRequestSourcesQuery();
  const create = useCreateQuoteRequestSource();
  const revoke = useRevokeQuoteRequestSource();
  const [name, setName] = useState('');
  // Held in memory only. Leaving this tab loses it, which is why the copy says to save it first.
  const [newKey, setNewKey] = useState<{ sourceId: string; name: string; key: string } | null>(null);
  const [revoking, setRevoking] = useState<QuoteRequestSourceDto | null>(null);

  const fail = (title: string, error: unknown) => toast({
    title,
    description: error instanceof Error ? error.message : 'Try again.',
    variant: 'destructive',
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const created = await create.mutateAsync(name.trim());
      setNewKey({ sourceId: created.source.id, name: created.source.name, key: created.key });
      setName('');
    } catch (error) {
      fail('Could not create the key', error);
    }
  };

  const confirmRevoke = async (source: QuoteRequestSourceDto) => {
    setRevoking(null);
    try {
      await revoke.mutateAsync(source.id);
      if (newKey?.sourceId === source.id) setNewKey(null);
      toast({ title: 'Key revoked', description: `${source.name} can no longer send requests.` });
    } catch (error) {
      fail('Could not revoke the key', error);
    }
  };

  if (query.isLoading) return <div role="status" aria-label="Loading website requests" className="h-40 animate-pulse rounded-2xl bg-muted" />;
  if (!query.data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Website requests could not be loaded</CardTitle>
          <CardDescription>{query.error?.message}</CardDescription>
        </CardHeader>
        <CardContent><Button variant="outline" onClick={() => query.refetch()}>Try again</Button></CardContent>
      </Card>
    );
  }

  const url = `${window.location.origin}${query.data.webhookPath}`;
  const { sources } = query.data;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Website requests</CardTitle>
          <CardDescription>Let your website send quote requests here. They appear under Quotes, in Requests.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <CopyField id="webhook-address" label="Webhook address" value={url} />

          {canManage ? (
            <form className="space-y-2" onSubmit={submit}>
              <label className="text-sm font-medium" htmlFor="source-name">Website name</label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input id="source-name" value={name} maxLength={80} placeholder="My website" onChange={(event) => setName(event.target.value)} />
                <Button type="submit" disabled={create.isPending || !name.trim()}>{create.isPending ? 'Creating…' : 'Create key'}</Button>
              </div>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">Ask an owner or admin to create or revoke keys.</p>
          )}

          {newKey ? (
            <section aria-label="New key" className="space-y-3 rounded-2xl bg-accent p-4">
              <p className="font-semibold">Save this key for {newKey.name} now. You won't see it again.</p>
              <CopyField id="new-key" label="Key" value={newKey.key} />
              <p className="text-sm">Keep it on your website's server. Never put it in the page itself, where visitors could copy it.</p>
              <Button variant="outline" onClick={() => setNewKey(null)}>I've saved it</Button>
            </section>
          ) : null}

          <details>
            <summary className="cursor-pointer text-sm font-medium">Example for your developer</summary>
            <pre className="mt-3 overflow-x-auto rounded-xl bg-muted p-4 text-xs"><code>{example(url)}</code></pre>
            <p className="mt-2 max-w-[65ch] text-sm text-muted-foreground">
              Phone and items are optional. Give each request its own requestId, and reuse it only when retrying the same request.
            </p>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Keys</CardTitle></CardHeader>
        <CardContent>
          {sources.length === 0 ? <p className="text-sm text-muted-foreground">No keys yet.</p> : (
            <ul className="divide-y">
              {sources.map((source) => (
                <li key={source.id} className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 break-words font-medium">
                      {source.name}
                      {source.revokedAt ? <Badge variant="secondary">Revoked</Badge> : null}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Ends in {source.keyHint} · Created {day.format(new Date(source.createdAt))} · {source.lastUsedAt ? `Last used ${day.format(new Date(source.lastUsedAt))}` : 'Never used'}
                    </p>
                  </div>
                  {canManage && !source.revokedAt ? (
                    <Button variant="outline" disabled={revoke.isPending} aria-label={`Revoke ${source.name}`} onClick={() => setRevoking(source)}>Revoke</Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={revoking !== null} onOpenChange={(open) => { if (!open) setRevoking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke the key for {revoking?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              That website stops sending requests straight away. This can't be undone, but you can create a new key. Requests you already have stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (revoking) void confirmRevoke(revoking); }}>Revoke key</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
