import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { QuoteRequestDto, QuoteRequestStatus } from '@ledgercraft/contracts';
import { Settings } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { ContentPanel } from '@/components/ui/ContentPanel';
import { EmptyState } from '@/components/ui/EmptyState';
import { useAuth } from '@/context/StableAuthContext';
import { RequestDetails } from '@/features/quote-requests/components/RequestDetails';
import {
  useQuoteRequestsQuery,
  useResolveRequestCustomer,
  useSetQuoteRequestStatus,
} from '@/features/quote-requests/hooks/useQuoteRequests';
import { useToast } from '@/hooks/use-toast';

const TABS: Array<{ value: QuoteRequestStatus; label: string; empty: string }> = [
  { value: 'new', label: 'New', empty: 'No new requests' },
  { value: 'quoted', label: 'Quoted', empty: 'No quoted requests' },
  { value: 'dismissed', label: 'Dismissed', empty: 'No dismissed requests' },
];

const received = new Intl.DateTimeFormat('en-NZ', { dateStyle: 'medium', timeStyle: 'short' });

const QuoteRequests = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { me } = useAuth();
  const canWrite = me?.permissions.includes('invoices.write') === true;
  const [status, setStatus] = useState<QuoteRequestStatus>('new');
  const query = useQuoteRequestsQuery(status);
  const setRequestStatus = useSetQuoteRequestStatus();
  const resolveCustomer = useResolveRequestCustomer();
  const busy = setRequestStatus.isPending || resolveCustomer.isPending;
  const requests = query.data?.pages.flatMap((page) => page.requests) ?? [];
  const counts = query.data?.pages[0]?.counts;
  const tab = TABS.find((entry) => entry.value === status) ?? TABS[0];

  const fail = (error: unknown) => toast({
    title: 'Could not update the request',
    description: error instanceof Error ? error.message : 'Try again.',
    variant: 'destructive',
  });

  const startQuote = async (request: QuoteRequestDto) => {
    try {
      const { customer, created } = await resolveCustomer.mutateAsync(request.id);
      toast({
        title: created ? 'Customer added' : 'Existing customer found',
        description: created ? `${customer.name} is now in your customers.` : `Using ${customer.name}, matched by email.`,
      });
      navigate(`/quotes/new?${new URLSearchParams({ requestId: request.id, customerId: customer.id })}`);
    } catch (error) {
      fail(error);
    }
  };

  const move = async (request: QuoteRequestDto, next: 'new' | 'dismissed') => {
    try {
      await setRequestStatus.mutateAsync({ id: request.id, status: next });
    } catch (error) {
      fail(error);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quote requests"
        description="Requests sent from your website. Turn one into a quote, then email it to the person who asked."
        backTo="/quotes"
      />

      <div className="flex gap-2 overflow-x-auto" role="group" aria-label="Filter by status">
        {TABS.map((entry) => (
          <button
            key={entry.value}
            type="button"
            aria-pressed={entry.value === status}
            onClick={() => setStatus(entry.value)}
            className={`rounded-full px-4 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${entry.value === status ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
          >
            {entry.label}
            {counts ? <span className="ml-1 tabular-nums">{counts[entry.value]}</span> : null}
          </button>
        ))}
      </div>

      {query.isLoading ? (
        <div role="status" aria-label="Loading quote requests" className="h-40 animate-pulse rounded-2xl bg-muted" />
      ) : null}

      {query.isError && requests.length === 0 ? (
        <ContentPanel>
          <p className="font-medium">Quote requests could not be loaded.</p>
          <p className="mt-1 text-sm text-muted-foreground">{query.error.message}</p>
          <Button className="mt-4" variant="outline" onClick={() => query.refetch()}>Try again</Button>
        </ContentPanel>
      ) : null}

      {query.isSuccess && requests.length === 0 ? (
        <EmptyState
          title={tab.empty}
          description={status === 'new' ? 'When someone asks for a quote on your website, it appears here.' : undefined}
          actions={status === 'new' ? [{
            icon: Settings,
            title: 'Connect your website',
            subtitle: 'Get the webhook address and a key in Settings',
            to: '/settings?tab=requests',
          }] : undefined}
        />
      ) : null}

      {requests.map((request) => (
        <ContentPanel key={request.id} className="space-y-4">
          <div>
            <h2 className="break-words text-lg font-semibold">{request.name}</h2>
            <p className="text-sm text-muted-foreground">
              {received.format(new Date(request.createdAt))} · {request.sourceName}
            </p>
          </div>
          <RequestDetails request={request} />
          <div className="flex flex-wrap gap-2">
            {request.quoteId ? (
              <Button variant="outline" asChild>
                <Link to={`/quotes/${request.quoteId}`}>View {request.quoteNumber ?? 'quote'}</Link>
              </Button>
            ) : null}
            {canWrite && request.status === 'new' ? (
              <>
                <Button disabled={busy} onClick={() => startQuote(request)}>Create quote</Button>
                <Button variant="ghost" disabled={busy} onClick={() => move(request, 'dismissed')}>Dismiss</Button>
              </>
            ) : null}
            {canWrite && request.status === 'dismissed' ? (
              <Button variant="outline" disabled={busy} onClick={() => move(request, 'new')}>Move back to New</Button>
            ) : null}
          </div>
        </ContentPanel>
      ))}

      {query.hasNextPage ? (
        <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
          {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      ) : null}
    </div>
  );
};

export default QuoteRequests;
