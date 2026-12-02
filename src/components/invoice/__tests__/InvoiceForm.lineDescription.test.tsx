import { fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import InvoiceForm from '../InvoiceForm';
import type { BusinessProfile, Customer } from '@/types';

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => vi.fn(), useBlocker: () => ({ state: 'unblocked' }) };
});
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/utils/pdfUtils', () => ({ generateInvoicePdf: vi.fn() }));
vi.mock('@/hooks/useAppData', () => ({ useAppData: () => ({ units: ['each'], itemCategories: [] }) }));
vi.mock('@/components/ui/form', () => ({
  Form: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  FormControl: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  FormField: ({ render }: { render?: (props: { field: { value: string; onChange: () => void } }) => React.ReactNode }) => (
    render ? <>{render({ field: { value: '', onChange: vi.fn() } })}</> : null
  ),
  FormItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  FormLabel: ({ children }: { children: React.ReactNode }) => <label>{children}</label>,
  FormMessage: () => null,
}));
vi.mock('@/components/ui/tabs', () => ({
  Tabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsTrigger: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
}));

const customer = {
  id: '1',
  name: 'Test Customer',
  email: 'test@example.com',
  address: null,
  city: null,
  state: null,
  zip: null,
  country: 'NZ',
} satisfies Customer;

const profile = {
  id: 'profile-1',
  name: 'Test Business',
  email: 'business@test.com',
  address: null,
  city: null,
  state: null,
  zip: null,
  country: 'NZ',
  quoteValidityDays: 30,
  defaultQuoteKind: 'quote',
} satisfies BusinessProfile;

/** Longer than the ~25 characters the one-line desktop field was clipping. */
const LONG_DESCRIPTION = 'Brand and website design for the spring catalogue';

function renderForm(documentKind: 'invoice' | 'quote') {
  return render(
    <BrowserRouter>
      <TooltipProvider>
        <InvoiceForm
          mode="create"
          documentKind={documentKind}
          customers={[customer]}
          businessProfile={profile}
          isLoadingCustomers={false}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
          generatedInvoiceNumber={documentKind === 'quote' ? 'QUO-2026-0001' : 'INV-001'}
        />
      </TooltipProvider>
    </BrowserRouter>,
  );
}

function descriptionField() {
  return screen.getByTestId('item-description-0');
}

describe('desktop line description', () => {
  it.each(['invoice', 'quote'] as const)(
    'shows a 40-character %s description in a wrapping field, not a one-line input',
    (documentKind) => {
      renderForm(documentKind);
      const field = descriptionField();
      expect(LONG_DESCRIPTION.length).toBeGreaterThanOrEqual(40);

      fireEvent.change(field, { target: { value: LONG_DESCRIPTION } });

      expect(field).toHaveValue(LONG_DESCRIPTION);
      expect(field.tagName, 'desktop description must wrap instead of scrolling inside a one-line input').toBe('TEXTAREA');
      expect(field.className).toMatch(/whitespace-pre-wrap/);
      expect(field.closest('td')?.className ?? '').toMatch(/min-w-\[24rem\]/);
    },
  );

  it.each(['invoice', 'quote'] as const)(
    'places the %s item picker beside the description instead of over the text',
    (documentKind) => {
      renderForm(documentKind);
      const field = descriptionField();
      const picker = field.parentElement?.querySelector('button');

      expect(picker, 'description row should include an item picker button').not.toBeNull();
      expect(picker).toHaveAttribute('type', 'button');
      expect(picker?.closest('.absolute'), 'item picker must not be positioned over the description').toBeNull();
      expect(field.parentElement?.className ?? '', 'description field must not be a positioning box for an overlay').not.toMatch(/\brelative\b/);
    },
  );
});
