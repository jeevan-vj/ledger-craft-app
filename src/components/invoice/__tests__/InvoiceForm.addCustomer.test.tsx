import type { ComponentProps } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import InvoiceForm from '../InvoiceForm';
import type { BusinessProfile, Customer } from '@/types';

const blockWhen = vi.hoisted(() => ({ current: undefined as boolean | undefined }));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useBlocker: (when: boolean) => {
      blockWhen.current = when;
      return { state: 'unblocked' as const, reset: vi.fn(), proceed: vi.fn() };
    },
  };
});

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/utils/pdfUtils', () => ({ generateInvoicePdf: vi.fn() }));
vi.mock('@/hooks/useAppData', () => ({ useAppData: () => ({ units: ['each'], itemCategories: [] }) }));

const customer: Customer = {
  id: 'cust-1',
  name: 'Harbour Client',
  email: 'client@harbour.test',
  address: '1 Quay Street',
  city: 'Auckland',
  state: null,
  zip: '1010',
  country: 'New Zealand',
};

const profile = {
  id: 'profile-1',
  name: 'Harbour & Co',
  email: 'accounts@harbour.test',
  address: null,
  city: null,
  state: null,
  zip: null,
  country: 'NZ',
  currency: 'NZD',
  quoteValidityDays: 30,
  defaultQuoteKind: 'quote',
  paymentTermDays: 30,
} satisfies BusinessProfile;

const CUSTOMER_REQUIRED = /Please select a customer to ensure accurate billing and maintain business relationships/;

function renderDocument(documentKind: 'invoice' | 'quote', extras: Partial<ComponentProps<typeof InvoiceForm>> = {}) {
  const onSubmit = vi.fn();
  const onAddCustomer = vi.fn();
  const view = render(
    <BrowserRouter>
      <TooltipProvider>
        <InvoiceForm
          mode="create"
          documentKind={documentKind}
          customers={[]}
          businessProfile={profile}
          isLoadingCustomers={false}
          onSubmit={onSubmit}
          onCancel={vi.fn()}
          onAddCustomer={onAddCustomer}
          generatedInvoiceNumber={documentKind === 'quote' ? 'QUO-2026-0001' : 'INV-001'}
          {...extras}
        />
      </TooltipProvider>
    </BrowserRouter>,
  );
  const form = document.querySelector('form[data-invoice-form]');
  if (!(form instanceof HTMLFormElement)) throw new Error('Invoice form was not rendered');
  const submitted = vi.fn();
  form.addEventListener('submit', submitted);
  return { ...view, onSubmit, onAddCustomer, submitted };
}

describe('InvoiceForm add customer', () => {
  beforeEach(() => {
    blockWhen.current = undefined;
    localStorage.clear();
    sessionStorage.clear();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
  });

  it.each(['invoice', 'quote'] as const)(
    'opens add customer on a %s without submitting or validating the document',
    async (documentKind) => {
      const user = userEvent.setup();
      const { onSubmit, onAddCustomer, submitted } = renderDocument(documentKind);

      await user.click(screen.getByRole('button', { name: 'Add new customer' }));

      await waitFor(() => expect(onAddCustomer).toHaveBeenCalledTimes(1));
      expect(submitted).not.toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.queryByText(CUSTOMER_REQUIRED)).not.toBeInTheDocument();
      expect(blockWhen.current).toBe(false);
    },
  );

  it.each(['invoice', 'quote'] as const)(
    'opens the %s customer search without submitting the document',
    async (documentKind) => {
      const user = userEvent.setup();
      const { onSubmit, submitted } = renderDocument(documentKind);

      await user.click(screen.getByTestId('customer-select'));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      expect(submitted).not.toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.queryByText(CUSTOMER_REQUIRED)).not.toBeInTheDocument();
      expect(blockWhen.current).toBe(false);
    },
  );

  it.each(['invoice', 'quote'] as const)(
    'still saves a ready %s from the Save draft button',
    async (documentKind) => {
      const user = userEvent.setup();
      const { onSubmit, submitted } = renderDocument(documentKind, {
        customers: [customer],
        initialTaxRate: 0,
        initialValues: {
          customerId: customer.id,
          currency: 'NZD',
          items: [{
            id: 'line-1',
            description: 'Consulting',
            quantity: 1,
            unit: 'each',
            rate: 100,
            rateUnit: 'each',
            total: 100,
            taxCode: 'exempt',
          }],
        },
      });

      await user.click(screen.getAllByRole('button', { name: 'Save draft' }).at(-1)!);

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      expect(submitted).toHaveBeenCalled();
      expect(screen.queryByText(CUSTOMER_REQUIRED)).not.toBeInTheDocument();
    },
  );

  it.each(['invoice', 'quote'] as const)(
    'selects a customer created from the %s sheet without validating or dirtying the document',
    async (documentKind) => {
      const { onSubmit, submitted } = renderDocument(documentKind, {
        customers: [customer],
        newlyAddedCustomer: customer,
      });

      await waitFor(() => expect(screen.getByTestId('customer-select')).toHaveTextContent('Harbour Client'));
      expect(submitted).not.toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.queryByText(CUSTOMER_REQUIRED)).not.toBeInTheDocument();
      expect(blockWhen.current).toBe(false);
    },
  );
});

describe('date fields', () => {
  it.each(['Invoice Date', 'Due Date'])('closes the %s calendar once a day is picked', async (label) => {
    const user = userEvent.setup();
    renderDocument('invoice');
    await user.click(screen.getByRole('button', { name: label }));
    const calendar = await screen.findByRole('grid');
    await user.click(within(calendar).getAllByRole('gridcell', { name: '15' })[0]);
    // Left open, the calendar floated over the page header on phones as the form scrolled.
    await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
  }, 15000);
});
