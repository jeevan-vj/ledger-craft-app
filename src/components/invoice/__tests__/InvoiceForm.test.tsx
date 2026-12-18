import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InvoiceForm from '../InvoiceForm';
import { Invoice, Customer, BusinessProfile } from '@/types/index';
import { upsertRecurringInvoiceTemplate } from '@/features/recurring/invoiceTemplate';

// Mock the AppContext
const mockAppContext = {
  createItem: vi.fn(),
  items: [],
  isLoadingItems: false,
  units: ['each', 'kg', 'g'],
};

vi.mock('@/context/AppContext', () => ({
  useAppContext: () => mockAppContext,
}));

// Mock react-router-dom
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useBlocker: () => ({ state: 'unblocked' }),
  };
});

// Mock other dependencies
vi.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => false,
}));

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast }),
}));

vi.mock('@/utils/pdfUtils', () => ({
  generateInvoicePdf: vi.fn(),
}));

vi.mock('@/hooks/useAppData', () => ({
  useAppData: () => ({ units: ['each', 'kg', 'g'], itemCategories: [] }),
}));

vi.mock('@/features/recurring/components/RepeatSchedulePanel', () => ({
  defaultRepeatSettings: () => ({
    schedule: { frequency: 'monthly', interval: 1, startDate: '2026-10-27', timezone: 'Pacific/Auckland', localTime: '09:00', dayOfMonth: 27 },
    delivery: { mode: 'draft', whenEmailUnavailable: 'draft' },
  }),
  RepeatSchedulePanel: () => <div>Repeat schedule panel</div>,
}));

vi.mock('@/features/recurring/invoiceTemplate', () => ({
  buildRecurringInvoicePayload: vi.fn(() => ({ kind: 'invoice', input: {} })),
  upsertRecurringInvoiceTemplate: vi.fn(),
}));

// Mock UI components
vi.mock('@/components/ui/form', () => ({
  Form: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  FormControl: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  FormField: ({ children, render }: { children?: React.ReactNode; render?: (props: { field: { value: string; onChange: ReturnType<typeof vi.fn> } }) => React.ReactNode }) =>
    render ? render({ field: { value: '', onChange: vi.fn() } }) : <div>{children}</div>,
  FormItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  FormLabel: ({ children }: { children: React.ReactNode }) => <label>{children}</label>,
  FormMessage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/components/ui/tabs', () => ({
  Tabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsTrigger: ({ children, ...props }: { children: React.ReactNode }) => (
    <button type="button" {...props}>{children}</button>
  ),
}));

const mockCustomers: Customer[] = [
  {
    id: '1',
    name: 'Test Customer',
    email: 'test@example.com',
    phone: '123-456-7890',
    address: '123 Test St',
    city: 'Test City',
    state: 'Test State',
    zip: '12345',
    country: 'Test Country',
    isVip: false,
    userId: 'user1',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

const mockBusinessProfile: BusinessProfile = {
  id: '1',
  name: 'Test Business',
  email: 'business@test.com',
  phone: '123-456-7890',
  address: '123 Business St',
  city: 'Business City',
  state: 'Business State',
  zip: '12345',
  country: 'Business Country',
  currency: 'USD',
  logoUrl: null,
  theme: {
    primary: '#3B82F6',
    secondary: '#06B6D4',
    accent: '#10B981',
    text: '#111827',
    textLight: '#6B7280',
    background: '#F9FAFB',
    surface: '#FFFFFF',
  },
  defaultNotes: 'Thank you for your business!',
  defaultTerms: 'Payment due within 30 days',
  userId: 'user1',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const defaultProps = {
  mode: 'create' as const,
  customers: mockCustomers,
  businessProfile: mockBusinessProfile,
  isLoadingCustomers: false,
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  availableItems: [],
  isLoadingItems: false,
  generatedInvoiceNumber: 'INV-001',
  isLoadingInvoiceNumber: false,
};

const InvoiceFormWrapper = ({ children }: { children: React.ReactNode }) => (
  <BrowserRouter>
    <TooltipProvider>{children}</TooltipProvider>
  </BrowserRouter>
);

const readyLineItem = {
  id: '1',
  description: 'Consulting',
  quantity: 1,
  unit: 'each',
  rate: 100,
  rateUnit: 'each',
  total: 100,
  taxCode: 'exempt' as const,
};

const readyInvoice: Partial<Invoice> = {
  invoiceNumber: 'INV-001',
  customerId: '1',
  date: new Date().toISOString(),
  dueDate: new Date(Date.now() + 86_400_000).toISOString(),
  items: [readyLineItem],
  subtotal: 100,
  taxAmount: 0,
  total: 100,
  status: 'draft',
  currency: 'USD',
  notes: 'Test notes',
  terms: 'Test terms',
};

function clickSaveDraft() {
  const form = document.querySelector('form[data-invoice-form]') as HTMLFormElement | null;
  if (!form) throw new Error('Invoice form was not rendered');
  form.requestSubmit();
}

describe('InvoiceForm Template Saving', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const lineWithoutGstCode = { ...readyLineItem, taxCode: undefined, taxes: undefined };
  const gstOffInvoice: Partial<Invoice> = {
    ...readyInvoice,
    items: [lineWithoutGstCode],
    subtotal: 100,
    taxAmount: 0,
    total: 100,
  };

  it('fits all four phone actions on screen instead of one overflowing row', () => {
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps} initialValues={readyInvoice} /></InvoiceFormWrapper>);
    // One flex row put Send at 388-485px on a 375px phone. Two columns keep every action visible.
    const phoneSend = screen.getAllByTestId('send-invoice-button').find((button) => button.closest('.fixed'));
    const actions = phoneSend?.closest('[data-testid="phone-invoice-actions"]');
    expect(actions?.className ?? '').toMatch(/grid-cols-2/);
  });

  it('keeps the phone action bar under pop-ups so it cannot cover their buttons', () => {
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps} initialValues={readyInvoice} /></InvoiceFormWrapper>);
    // Drawers and dialogs sit at z-50. At z-[100] this bar painted Save draft over
    // Create Customer while taps went to the drawer underneath.
    const bar = screen.getByTestId('phone-invoice-actions').closest('.fixed');
    expect(bar?.className ?? '').toMatch(/\bz-40\b/);
  });

  it('keeps quantity and rate readable when the desktop line table is narrow', () => {
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps} initialValues={readyInvoice} /></InvoiceFormWrapper>);
    // w-full alone lets the table squeeze these inputs to about 30px at 1024px,
    // which hides the typed value. A floor keeps it visible; the table scrolls instead.
    expect(screen.getByTestId('item-quantity-0').className).toMatch(/min-w-\[/);
    expect(screen.getByTestId('item-rate-0').className).toMatch(/min-w-\[/);
    expect(screen.getByTestId('item-amount-0').className).toMatch(/whitespace-nowrap/);
  });

  it('saves a GST-off invoice for an unregistered business without a zero-rated or exempt code', async () => {
    const onSubmit = vi.fn();
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps}
      businessProfile={{ ...mockBusinessProfile, gstRegistrationStatus: 'not_registered', defaultTaxRate: 0 }}
      initialTaxRate={0}
      initialValues={gstOffInvoice}
      onSubmit={onSubmit} /></InvoiceFormWrapper>);
    expect(screen.queryByRole('combobox', { name: 'GST code for line 1' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('GST code for line 1')).not.toBeInTheDocument();
    clickSaveDraft();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({
      description: 'Choose zero-rated or exempt for each line that does not carry GST.',
    }));
  });

  it('treats a missing GST registration as not registered and still saves', async () => {
    const onSubmit = vi.fn();
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps}
      businessProfile={{ ...mockBusinessProfile, gstRegistrationStatus: undefined, defaultTaxRate: 0 }}
      initialTaxRate={0}
      initialValues={gstOffInvoice}
      onSubmit={onSubmit} /></InvoiceFormWrapper>);
    clickSaveDraft();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'GST code' }));
  });

  it('still blocks a registered business until each GST-off line is zero-rated or exempt', async () => {
    const onSubmit = vi.fn();
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps}
      businessProfile={{ ...mockBusinessProfile, country: 'NZ', gstRegistrationStatus: 'registered', taxId: '49098576', defaultTaxRate: 0 }}
      initialTaxRate={0}
      initialValues={gstOffInvoice}
      onSubmit={onSubmit} /></InvoiceFormWrapper>);
    expect(screen.getByLabelText('GST code for line 1')).toBeInTheDocument();
    clickSaveDraft();
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'GST code',
      description: 'Choose zero-rated or exempt for each line that does not carry GST.',
    })));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('blocks saving a registered NZ tax invoice over1000 until the buyer has an identifier', async () => {
    const onSubmit = vi.fn();
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps}
      customers={[{ ...mockCustomers[0], email: '', address: null, phone: null }]}
      businessProfile={{ ...mockBusinessProfile, country: 'NZ', currency: 'NZD', gstRegistrationStatus: 'registered', taxId: '49098576' }}
      initialValues={{ ...readyInvoice, currency: 'NZD', items: [{ ...readyLineItem, rate: 1000.01, total: 1000.01 }], subtotal: 1000.01, total: 1000.01 }}
      onSubmit={onSubmit} /></InvoiceFormWrapper>);
    clickSaveDraft();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/buyer.*identifier/i));
    expect(screen.getByRole('button', { name: 'Edit buyer details in Customers' })).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it('uses the canonical GST-inclusive1000 boundary instead of adding GST twice in the preview', async () => {
    const onSubmit = vi.fn();
    render(<InvoiceFormWrapper><InvoiceForm {...defaultProps}
      customers={[{ ...mockCustomers[0], email: '', address: null, phone: null }]}
      businessProfile={{ ...mockBusinessProfile, country: 'NZ', currency: 'NZD', gstRegistrationStatus: 'registered', taxId: '49098576', defaultTaxRate: 15 }}
      initialTaxRate={15} initialTaxInclusive={true}
      initialValues={{ ...readyInvoice, currency: 'NZD', taxInclusive: true, items: [{ ...readyLineItem, rate: 1000, total: 1000 }], subtotal: 869.57, taxAmount: 130.43, total: 1000 }}
      onSubmit={onSubmit} /></InvoiceFormWrapper>);
    clickSaveDraft();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][2]).toBe(1000);
    expect(onSubmit.mock.calls[0][3]).toBe(869.57);
    expect(onSubmit.mock.calls[0][4]).toBe(130.43);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('should include templateName in form submission for create mode', async () => {
    const mockOnSubmit = vi.fn();

    render(
      <InvoiceFormWrapper>
        <InvoiceForm {...defaultProps} initialValues={readyInvoice} onSubmit={mockOnSubmit} />
      </InvoiceFormWrapper>
    );

    await waitFor(() => {
      expect(document.querySelector('form[data-invoice-form]')).toBeTruthy();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /^preview$/i })[0]);
    fireEvent.click(await screen.findByText('Modern'));
    clickSaveDraft();

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });

    const formValues = mockOnSubmit.mock.calls[0][0];
    expect(formValues).toHaveProperty('templateName', 'modern');
  });

  it('should include templateName in form submission for edit mode', async () => {
    const mockOnSubmit = vi.fn();

    render(
      <InvoiceFormWrapper>
        <InvoiceForm
          {...defaultProps}
          mode="edit"
          initialValues={{ ...readyInvoice, id: '1', templateName: 'classic' }}
          onSubmit={mockOnSubmit}
        />
      </InvoiceFormWrapper>
    );

    await waitFor(() => {
      expect(document.querySelector('form[data-invoice-form]')).toBeTruthy();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /^preview$/i })[0]);
    fireEvent.click(await screen.findByText('Corporate'));
    clickSaveDraft();

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });

    expect(mockOnSubmit.mock.calls[0][0].templateName).toBe('corporate');
  });

  it('should default to classic template when no template is specified', async () => {
    const mockOnSubmit = vi.fn();

    render(
      <InvoiceFormWrapper>
        <InvoiceForm {...defaultProps} initialValues={readyInvoice} onSubmit={mockOnSubmit} />
      </InvoiceFormWrapper>
    );

    await waitFor(() => {
      expect(document.querySelector('form[data-invoice-form]')).toBeTruthy();
    });

    clickSaveDraft();

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });

    expect(mockOnSubmit.mock.calls[0][0].templateName).toBe('classic');
  });

  it('shows repeat settings and creates one source-linked template after save', async () => {
    const mockOnSubmit = vi.fn().mockResolvedValue({
      id: '22222222-2222-4222-8222-222222222222',
      invoiceNumber: 'INV-001',
    });

    render(
      <InvoiceFormWrapper>
        <InvoiceForm {...defaultProps} initialValues={readyInvoice} onSubmit={mockOnSubmit} />
      </InvoiceFormWrapper>,
    );

    fireEvent.click(await screen.findByRole('switch', { name: 'Repeat this invoice' }));
    expect(screen.getByText('Repeat schedule panel')).toBeInTheDocument();
    clickSaveDraft();

    await waitFor(() => expect(upsertRecurringInvoiceTemplate).toHaveBeenCalledTimes(1));
    expect(upsertRecurringInvoiceTemplate).toHaveBeenCalledWith(expect.objectContaining({
      sourceInvoiceId: '22222222-2222-4222-8222-222222222222',
    }));
  });
});
