import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseFrom = vi.hoisted(() => vi.fn());
const getPublicInvoice = vi.hoisted(() => vi.fn());

vi.mock('@/integrations/supabase/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/integrations/supabase/client')>();
  return { ...actual, supabase: new Proxy(actual.supabase, { get: (target, key) => key === 'from' ? supabaseFrom : Reflect.get(target, key) }) };
});
vi.mock('@/services/supabaseService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/supabaseService')>();
  return { ...actual, publicInvoiceService: { getPublicInvoice } };
});

import { ToastProvider } from '@/hooks/use-toast';
import PublicInvoice from '../PublicInvoice';

describe('PublicInvoice legacy link', () => {
  beforeEach(() => {
    supabaseFrom.mockReset();
    getPublicInvoice.mockReset();
  });

  it('explains that legacy invoice links are retired without calling Supabase', async () => {
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/public/invoice/11111111-1111-1111-1111-111111111111']}>
          <Routes>
            <Route path="/public/invoice/:invoiceId" element={<PublicInvoice />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'This invoice link is no longer supported' })).toBeInTheDocument();
    expect(screen.getByText('This legacy invoice link is no longer supported. Please ask the sender for a new share link.')).toBeInTheDocument();
    expect(screen.queryByText(/Loading invoice/i)).not.toBeInTheDocument();
    expect(getPublicInvoice).not.toHaveBeenCalled();
    expect(supabaseFrom).not.toHaveBeenCalled();
  });
});
