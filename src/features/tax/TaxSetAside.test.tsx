import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { TaxSetAsideResponse } from '@ledgercraft/contracts';
import { TaxSetAsideCard } from './TaxSetAsideCard';
import { TaxSetAsidePanel } from './TaxSetAsidePanel';
import { entityTypeNeeded, taxSetAsideFixture } from './taxSetAside.fixture';

const label = 'Estimate only — not tax advice and not a filed return';
function show(ui: ReactElement, first: TaxSetAsideResponse | number, saved: TaxSetAsideResponse | number = first) {
  const fetchMock = vi.fn(async (_path: string, init?: RequestInit) => {
    const value = init?.method === 'PUT' ? saved : first;
    return typeof value === 'number' ? new Response(JSON.stringify({ error: { code: 'INTERNAL', message: 'x' } }), { status: value }) : new Response(JSON.stringify(value), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
  return fetchMock;
}
const sent = (mock: ReturnType<typeof show>) => mock.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init!.body)) as unknown);
afterEach(() => vi.unstubAllGlobals());

it('shows the total, both parts and the estimate label on the dashboard', async () => {
  show(<TaxSetAsideCard />, taxSetAsideFixture());
  expect(await screen.findByText('$19,220.50')).toBeInTheDocument();
  expect(screen.getByText('$9,000.00')).toBeInTheDocument();
  expect(screen.getByText('$10,220.50')).toBeInTheDocument();
  expect(screen.getByText(label)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'See how it is worked out' })).toHaveAttribute('href', '/ird-reports?view=set-aside');
});
it('asks for setup on the dashboard instead of showing a partial total', async () => {
  show(<TaxSetAsideCard />, entityTypeNeeded());
  expect(await screen.findByText('Choose sole trader or company to estimate income tax.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Finish setup' })).toBeInTheDocument();
  expect(screen.queryByText('Income tax')).not.toBeInTheDocument();
});
it('offers a retry when the dashboard estimate fails', async () => {
  show(<TaxSetAsideCard />, 500);
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
});
it('explains each band and GST period, and that the bands add up', async () => {
  show(<TaxSetAsidePanel canWrite />, taxSetAsideFixture());
  expect(await screen.findByText('$15,600.00 at 10.5%')).toBeInTheDocument();
  expect(screen.getByText('$37,900.00 at 17.5%')).toBeInTheDocument();
  expect(screen.getByText('$6,500.00 at 30%')).toBeInTheDocument();
  expect(screen.getByText('Finished, not filed · due 15 Jan 2027')).toBeInTheDocument();
  expect(screen.getAllByText(label).length).toBeGreaterThan(0);
});
it('saves a first choice with exact amounts and shows the new figure', async () => {
  const mock = show(<TaxSetAsidePanel canWrite />, entityTypeNeeded(), taxSetAsideFixture({ inputs: { otherIncome: '1200.50', lastYearResidualTax: '8000.00', provisionalTaxPaid: '0.00' } }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save tax details' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose sole trader or company.');
  expect(screen.queryByLabelText('Other income this year')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Sole trader'));
  fireEvent.change(screen.getByLabelText('Other income this year'), { target: { value: '$1,200.5' } });
  fireEvent.change(screen.getByLabelText('Last year’s residual income tax'), { target: { value: '8000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save tax details' }));
  expect(await screen.findByText('$19,220.50')).toBeInTheDocument();
  expect(sent(mock)).toEqual([{ taxYear: 2027, entityType: 'sole_trader', otherIncome: '1200.50', lastYearResidualTax: '8000.00', provisionalTaxPaid: '0.00' }]);
});
it('rejects a bad amount and keeps typed answers when saving fails', async () => {
  const mock = show(<TaxSetAsidePanel canWrite />, taxSetAsideFixture(), 500);
  const paid = await screen.findByLabelText('Provisional tax paid this year');
  fireEvent.change(paid, { target: { value: '-5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save tax details' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter amounts of zero or more');
  expect(sent(mock)).toHaveLength(0);
  fireEvent.change(paid, { target: { value: '400' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save tax details' }));
  await waitFor(() => expect(sent(mock)).toHaveLength(1));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(paid).toHaveValue('400');
});
it('shows instalments, and gives read-only people no form', async () => {
  show(<TaxSetAsidePanel canWrite={false} />, taxSetAsideFixture({ provisional: { status: 'expected', total: '8400.00', notes: [], instalments: [{ number: 1, dueDate: '2026-08-28', amount: '2800.00' }, { number: 2, dueDate: '2027-01-15', amount: '2800.00' }, { number: 3, dueDate: '2027-05-07', amount: '2800.00' }] } }));
  expect(await screen.findByText('Due 7 May 2027')).toBeInTheDocument();
  expect(screen.getByText('$8,400.00')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save tax details' })).not.toBeInTheDocument();
});
