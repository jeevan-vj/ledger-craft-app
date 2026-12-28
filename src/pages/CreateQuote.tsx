import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import InvoiceForm from '@/components/invoice/InvoiceForm';
import CustomerFormDrawer, { type CustomerFormValues } from '@/components/customer/CustomerFormDrawer';
import { useCustomerDirectory } from '@/features/customers/hooks/useCustomerDirectory';
import { Button } from '@/components/ui/button';
import { ContentPanel } from '@/components/ui/ContentPanel';
import { quoteRequestsApi } from '@/features/quote-requests/api/quoteRequestsApi';
import { RequestDetails } from '@/features/quote-requests/components/RequestDetails';
import { useQuoteRequestQuery } from '@/features/quote-requests/hooks/useQuoteRequests';
import { requestDraft } from '@/features/quote-requests/requestDraft';
import { quoteQueryKeys } from '@/features/quotes/hooks/useQuotes';
import { quotesApi, quoteShareUrl, type QuoteFormInput } from '@/features/quotes/api/quotesApi';
import type { Quote, QuoteKind } from '@/features/quotes/types';
import { useAppData } from '@/hooks/useAppData';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/invoiceUtils';
import type { AdditionalCharge, Customer, Invoice, LineItem } from '@/types';

const CreateQuote = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { businessProfile, items, isLoadingItems, refreshBusinessProfile } = useAppData();
  const { customers, isLoadingCustomers, createCustomer } = useCustomerDirectory();
  const [newlyAddedCustomer, setNewlyAddedCustomer] = useState<Customer | null>(null);
  const [isCustomerDrawerOpen, setIsCustomerDrawerOpen] = useState(false);
  const [quoteNumber, setQuoteNumber] = useState<string | undefined>();
  const [isLoadingNumber, setIsLoadingNumber] = useState(true);
  const [params] = useSearchParams();
  const requestId = params.get('requestId');
  const requestCustomerId = params.get('customerId');
  const requestQuery = useQuoteRequestQuery(requestId);
  const request = requestQuery.data;
  const [requestValues, setRequestValues] = useState<Partial<Invoice> | null>(null);

  // The form resets whenever its starting values change, so they are set once. It also reads GST and other
  // defaults only when it opens, so it must not open before the business profile is there.
  useEffect(() => {
    if (requestValues || !request || request.status === 'quoted' || isLoadingNumber || !businessProfile) return;
    setRequestValues(requestDraft(request, requestCustomerId, businessProfile.currency || 'NZD'));
  }, [requestValues, request, requestCustomerId, isLoadingNumber, businessProfile]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoadingNumber(true);
      try {
        await refreshBusinessProfile();
        const next = await quotesApi.nextNumber();
        if (!cancelled) setQuoteNumber(next);
      } catch (error) {
        if (!cancelled) {
          toast({
            title: 'Could not prepare a quote number',
            description: error instanceof Error ? error.message : 'Try again.',
            variant: 'destructive',
          });
        }
      } finally {
        if (!cancelled) setIsLoadingNumber(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
    // refreshBusinessProfile is not stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (
    values: {
      customerId: string;
      date: Date;
      dueDate: Date;
      kind?: QuoteKind;
      notes?: string;
      terms?: string;
      currency?: string;
      templateName?: string;
      taxRate?: number;
      taxInclusive?: boolean;
      discountType?: 'fixed' | 'percent';
      discountPercent?: number | null;
    },
    lineItems: LineItem[],
    _total: number,
    _subtotal: number,
    _taxAmount: number,
    additionalCharges: number,
    discount: number,
    additionalChargesList?: AdditionalCharge[],
    intent: 'draft' | 'send' = 'draft',
  ) => {
    const input: QuoteFormInput = {
      customerId: values.customerId,
      date: formatDate(values.date),
      expiryDate: formatDate(values.dueDate),
      kind: values.kind ?? businessProfile?.defaultQuoteKind ?? 'quote',
      notes: values.notes || null,
      terms: values.terms || null,
      currency: values.currency || 'NZD',
      templateName: values.templateName ?? null,
      taxRate: values.taxRate ?? 0,
      taxInclusive: values.taxInclusive ?? true,
      discountType: values.discountType,
      discountPercent: values.discountPercent,
      discount,
      additionalCharges,
      additionalChargesList,
      items: lineItems.filter((item) => item.description.trim() && item.quantity > 0),
    };
    let created: Quote;
    try {
      created = requestId ? await quoteRequestsApi.createQuote(requestId, input) : await quotesApi.create(input);
    } catch (error) {
      toast({
        title: 'Could not save the quote',
        description: error instanceof Error ? error.message : 'Try again.',
        variant: 'destructive',
      });
      // The form keeps its values and stays open when saving fails.
      throw error;
    }
    if (intent === 'send') {
      try {
        const share = await quotesApi.share(created.id, { templateName: created.templateName ?? undefined });
        const url = quoteShareUrl(share.shareToken);
        let copied = false;
        try {
          await navigator.clipboard.writeText(url);
          copied = true;
        } catch {
          copied = false;
        }
        toast({
          title: copied ? 'Quote saved and link copied' : 'Quote saved',
          description: copied ? url : `Share this link: ${url}`,
        });
      } catch (error) {
        toast({
          title: 'Quote saved',
          description: error instanceof Error ? error.message : 'The share link could not be created. Open the quote and try again.',
          variant: 'destructive',
        });
      }
    } else {
      toast({ title: 'Draft saved', description: `${created.quoteNumber} is saved as a draft.` });
    }
    await queryClient.invalidateQueries({ queryKey: quoteQueryKeys.all });
    navigate(`/quotes/${created.id}`);
  };

  const handleAddCustomer = async (values: CustomerFormValues) => {
    try {
      const customer = await createCustomer({
        name: values.name,
        email: values.email || null,
        phone: values.phone || null,
        address: values.address || null,
        city: values.city || null,
        state: values.state || null,
        zip: values.zip || null,
        country: values.country || 'New Zealand',
        isVip: values.is_vip,
      });
      setNewlyAddedCustomer(customer);
      setIsCustomerDrawerOpen(false);
      toast({ title: 'Customer added', description: `${customer.name} is ready to use on this quote.` });
    } catch (error) {
      toast({
        title: 'Could not add the customer',
        description: error instanceof Error ? error.message : 'Try again.',
        variant: 'destructive',
      });
    }
  };

  if (requestId && !requestValues) {
    if (request?.status === 'quoted' && request.quoteId) {
      return (
        <ContentPanel>
          <p className="font-medium">This request already has a quote.</p>
          <Button className="mt-4" asChild><Link to={`/quotes/${request.quoteId}`}>View {request.quoteNumber ?? 'quote'}</Link></Button>
        </ContentPanel>
      );
    }
    if (requestQuery.isError) {
      return (
        <ContentPanel>
          <p className="font-medium">The quote request could not be loaded.</p>
          <p className="mt-1 text-sm text-muted-foreground">{requestQuery.error.message}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => requestQuery.refetch()}>Try again</Button>
            <Button variant="ghost" asChild><Link to="/quotes/requests">Back to requests</Link></Button>
          </div>
        </ContentPanel>
      );
    }
    if (request && !isLoadingNumber && !businessProfile) {
      return (
        <ContentPanel>
          <p className="font-medium">Your business details could not be loaded.</p>
          <p className="mt-1 text-sm text-muted-foreground">They set the GST and currency on this quote.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => refreshBusinessProfile()}>Try again</Button>
            <Button variant="ghost" asChild><Link to="/settings">Open Settings</Link></Button>
          </div>
        </ContentPanel>
      );
    }
    return <div role="status" aria-label="Loading quote request" className="h-40 animate-pulse rounded-2xl bg-muted" />;
  }

  return (
    <>
      {request ? (
        <ContentPanel className="mb-6 space-y-3">
          <div>
            <h2 className="break-words text-lg font-semibold">Request from {request.name}</h2>
            <p className="text-sm text-muted-foreground">Only you see this. Add your prices below.</p>
          </div>
          <RequestDetails request={request} />
        </ContentPanel>
      ) : null}
      <InvoiceForm
        initialValues={requestValues ?? undefined}
        draftKey={requestId ? `request-${requestId}` : undefined}
        mode="create"
        documentKind="quote"
        initialQuoteKind={businessProfile?.defaultQuoteKind ?? 'quote'}
        customers={customers}
        businessProfile={businessProfile}
        isLoadingCustomers={isLoadingCustomers}
        onSubmit={handleSubmit}
        onCancel={() => navigate(requestId ? '/quotes/requests' : '/quotes')}
        onAddCustomer={() => setIsCustomerDrawerOpen(true)}
        newlyAddedCustomer={newlyAddedCustomer}
        availableItems={items}
        isLoadingItems={isLoadingItems}
        generatedInvoiceNumber={quoteNumber}
        isLoadingInvoiceNumber={isLoadingNumber}
      />
      <CustomerFormDrawer
        open={isCustomerDrawerOpen}
        onOpenChange={setIsCustomerDrawerOpen}
        initialValues={null}
        onSubmit={handleAddCustomer}
      />
    </>
  );
};

export default CreateQuote;
