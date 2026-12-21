import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Invoice, InvoiceStatus } from '@/types';
import Invoices from '../Invoices';

const state = vi.hoisted(() => ({
  invoices: [] as Invoice[],
  isLoadingInvoices: false,
}));

vi.mock('@/hooks/useAppData', () => ({
  useAppData: () => ({
    invoices: state.invoices,
    isLoadingInvoices: state.isLoadingInvoices,
    refreshInvoices: vi.fn(),
    businessProfile: null,
    deleteInvoice: vi.fn(),
    updateInvoiceStatus: vi.fn(),
  }),
}));
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => false }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/services/paymentService', () => ({
  paymentService: { createPayment: vi.fn() },
}));
vi.mock('@/features/invoices/api/invoicesApi', () => ({
  invoicesApi: { exportUrl: '/api/invoices/export', duplicate: vi.fn() },
}));

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  window.matchMedia = (query: string) => ({
    matches: width < 768 && query.includes('max-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  }) as MediaQueryList;
}

function invoice(overrides: Omit<Partial<Invoice>, 'status'> & { id: string; invoiceNumber: string; status: string }): Invoice {
  const { status, ...rest } = overrides;
  return {
    customerId: 'customer-wellington',
    customer: {
      id: 'customer-wellington',
      name: 'Wellington Print Ltd',
      email: 'accounts@wellington-print.example',
      address: null,
      city: 'Wellington',
      state: null,
      zip: null,
      country: 'NZ',
    },
    date: '2026-04-02',
    dueDate: '2026-04-30',
    items: [],
    subtotal: 100,
    taxAmount: 15,
    total: 115,
    balanceDue: 115,
    totalPaid: 0,
    paymentStatus: 'unpaid',
    currency: 'NZD',
    ...rest,
    status: status as InvoiceStatus,
  };
}

function renderList() {
  return render(
    <MemoryRouter>
      <Invoices />
    </MemoryRouter>,
  );
}

function rowFor(number: string) {
  return screen.getByRole('row', { name: new RegExp(number) });
}

function expectSingleLine(row: HTMLElement, text: string) {
  const cell = within(row).getByText(text).closest('td');
  expect(cell, `${text} should sit in a table cell`).not.toBeNull();
  expect(cell?.className ?? '', `${text} should not wrap at desktop width`).toMatch(/whitespace-nowrap/);
}

describe('Invoice list desktop table', () => {
  beforeEach(() => {
    state.invoices = [];
    state.isLoadingInvoices = false;
    setViewport(1440);
  });

  it('records a payment on a sent invoice that has never had a collection', () => {
    state.invoices = [invoice({ id: 'sent-unpaid', invoiceNumber: 'INV-2026-0001', status: 'sent' })];
    renderList();
    const row = rowFor('INV-2026-0001');
    expect(within(row).getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Recover payment' })).not.toBeInTheDocument();
  });

  it('records a payment on an overdue invoice with a balance due', () => {
    state.invoices = [invoice({
      id: 'overdue',
      invoiceNumber: 'INV-2026-0002',
      status: 'overdue',
      balanceDue: 40,
      totalPaid: 75,
      paymentStatus: 'partially_paid',
    })];
    renderList();
    expect(within(rowFor('INV-2026-0002')).getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recover payment' })).not.toBeInTheDocument();
  });

  it('hides the payment action when nothing is collectable', () => {
    state.invoices = [
      invoice({ id: 'paid', invoiceNumber: 'INV-PAID', status: 'paid', balanceDue: 0, totalPaid: 115, paymentStatus: 'paid' }),
      invoice({ id: 'draft', invoiceNumber: 'INV-DRAFT', status: 'draft', balanceDue: 115 }),
      invoice({ id: 'cancelled', invoiceNumber: 'INV-CANCELLED', status: 'cancelled', balanceDue: 115 }),
      invoice({ id: 'void', invoiceNumber: 'INV-VOID', status: 'void', balanceDue: 115 }),
      invoice({ id: 'zero', invoiceNumber: 'INV-ZERO', status: 'sent', balanceDue: 0, total: 115, totalPaid: 115, paymentStatus: 'unpaid' }),
    ];
    renderList();
    expect(screen.queryAllByRole('button', { name: 'Record payment' })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: 'Recover payment' })).toHaveLength(0);
  });

  it('records a payment from the narrow card when a balance is due', () => {
    setViewport(390);
    state.invoices = [invoice({ id: 'sent-unpaid', invoiceNumber: 'INV-2026-0001', status: 'sent' })];
    renderList();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recover payment' })).not.toBeInTheDocument();
  });

  it('keeps invoice number, customer, and dates on one line at 1440px', () => {
    state.invoices = [invoice({ id: 'sent-unpaid', invoiceNumber: 'INV-2026-0001', status: 'sent' })];
    renderList();
    const row = rowFor('INV-2026-0001');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expectSingleLine(row, 'INV-2026-0001');
    expectSingleLine(row, 'Wellington Print Ltd');
    expectSingleLine(row, '2026-04-02');
    expectSingleLine(row, '2026-04-30');
  });

  it('keeps the status label visible when a payment moves a sent invoice to paid', () => {
    state.invoices = [invoice({ id: 'sent-unpaid', invoiceNumber: 'INV-2026-0001', status: 'sent' })];
    const { rerender } = renderList();
    expect(within(rowFor('INV-2026-0001')).getByRole('combobox')).toHaveTextContent('Sent');

    state.invoices = [invoice({ id: 'sent-unpaid', invoiceNumber: 'INV-2026-0001', status: 'paid', balanceDue: 0, totalPaid: 115, paymentStatus: 'paid' })];
    rerender(<MemoryRouter><Invoices /></MemoryRouter>);
    expect(within(rowFor('INV-2026-0001')).getByRole('combobox')).toHaveTextContent('Paid');
  });

  it('names every status in its pill, including ones the menu does not offer', () => {
    state.invoices = [
      invoice({ id: 'overdue', invoiceNumber: 'INV-OVERDUE', status: 'overdue' }),
      invoice({ id: 'void', invoiceNumber: 'INV-VOID', status: 'void' }),
    ];
    renderList();
    expect(within(rowFor('INV-OVERDUE')).getByRole('combobox')).toHaveTextContent('Overdue');
    expect(within(rowFor('INV-VOID')).getByRole('combobox')).toHaveTextContent('Void');
  });

  it('keeps row actions reachable and the invoice openable when the table scrolls', () => {
    state.invoices = [invoice({ id: 'sent-unpaid', invoiceNumber: 'INV-2026-0001', status: 'sent' })];
    renderList();
    const row = rowFor('INV-2026-0001');
    expect(within(row).getByRole('link', { name: 'INV-2026-0001' })).toHaveAttribute('href', '/invoices/sent-unpaid');
    const actions = within(row).getByRole('button', { name: 'Record payment' }).closest('td');
    expect(actions?.className ?? '').toMatch(/sticky/);
    expect(actions?.className ?? '').toMatch(/right-0/);
    expect(screen.getByRole('columnheader', { name: 'Actions' }).className).toMatch(/sticky/);
  });

  it('locks the status menu on invoices with no valid status change', () => {
    state.invoices = [
      invoice({ id: 'paid', invoiceNumber: 'INV-PAID', status: 'paid', balanceDue: 0, totalPaid: 115, paymentStatus: 'paid' }),
      invoice({ id: 'cancelled', invoiceNumber: 'INV-CANCELLED', status: 'cancelled', balanceDue: 115 }),
      invoice({ id: 'sent-unpaid', invoiceNumber: 'INV-2026-0001', status: 'sent' }),
    ];
    renderList();
    expect(within(rowFor('INV-PAID')).getByRole('combobox')).toBeDisabled();
    expect(within(rowFor('INV-CANCELLED')).getByRole('combobox')).toBeDisabled();
    expect(within(rowFor('INV-2026-0001')).getByRole('combobox')).not.toBeDisabled();
  });
});

