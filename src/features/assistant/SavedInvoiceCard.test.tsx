import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { SavedInvoiceCard } from './SavedInvoiceCard';
import { NewCustomerCard } from './NewCustomerCard';

describe('chat cards', () => {
  it('says when the saved invoice could not be loaded and lets the owner try again', async () => {
    const get = vi.spyOn(invoicesApi, 'get').mockRejectedValueOnce(new Error('offline'));
    render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><SavedInvoiceCard invoiceId="inv-1" /></QueryClientProvider></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load this invoice.");
    get.mockReturnValueOnce(new Promise(() => undefined));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(get).toHaveBeenCalledTimes(2);
    get.mockRestore();
  });

  it('gives two new-customer cards for the same name their own fields', () => {
    render(<><NewCustomerCard name="Mike Ross" onCreated={() => undefined} /><NewCustomerCard name="Mike Ross" onCreated={() => undefined} /></>);
    const names = screen.getAllByLabelText('Customer name');
    expect(names).toHaveLength(2);
    expect(names[0]?.id).not.toBe(names[1]?.id);
  });
});
