import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import InvoiceForm from '../InvoiceForm';
import type { BusinessProfile } from '@/types';

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useBlocker: () => ({ state: 'unblocked' as const, reset: vi.fn(), proceed: vi.fn() }),
  };
});
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/utils/pdfUtils', () => ({ generateInvoicePdf: vi.fn() }));
vi.mock('@/hooks/useAppData', () => ({ useAppData: () => ({ units: ['each'], itemCategories: [] }) }));

const profile = {
  id: 'profile-1',
  name: 'Kowhai Design Ltd',
  email: 'accounts@kowhai.test',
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

describe('phone line item drawer', () => {
  it('scrolls its fields so Done stays reachable on a short screen', async () => {
    const user = userEvent.setup();
    render(
      <BrowserRouter>
        <TooltipProvider>
          <InvoiceForm
            mode="create"
            customers={[]}
            businessProfile={profile}
            isLoadingCustomers={false}
            onSubmit={vi.fn()}
            onCancel={vi.fn()}
            generatedInvoiceNumber="INV-001"
          />
        </TooltipProvider>
      </BrowserRouter>,
    );
    await user.click(screen.getByText('Untitled Item'));
    const drawer = await screen.findByRole('dialog');
    // On a 375x812 phone the fields pushed Done to 883px with nothing to scroll.
    const body = within(drawer).getByLabelText('Line item details');
    expect(body.className).toMatch(/overflow-y-auto/);
    expect(body.className).toMatch(/min-h-0/);
    expect(within(drawer).getByRole('button', { name: /done/i })).toBeInTheDocument();
  }, 20000);
});
