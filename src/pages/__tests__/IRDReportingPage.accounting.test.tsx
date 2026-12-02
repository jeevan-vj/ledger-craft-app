import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import IRDReportingPage from '../IRDReportingPage';

vi.mock('@/context/StableAuthContext', () => ({ useAuth: () => ({ me: { permissions: ['banking.write'] } }) }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
const settings = { gstRegistrationStatus: 'registered', taxId: '49091850', gstRegisteredFrom: '2026-11-01', gstAccountingBasis: 'invoice', gstFilingFrequency: 'monthly', gstPeriodAnchor: 3, configured: true, reviewRequired: false, warnings: [] };
const period = { periodStart: '2026-11-01', periodEnd: '2026-11-30', dueDate: '2027-01-15', status: 'not_started', taxReturnId: null, netGst: null, irdReference: null };
let saved: Record<string, unknown>; let writes: Array<{ path: string; body: Record<string, unknown> }>;
beforeEach(() => {
  writes = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    if (body) writes.push({ path, body });
    let value: unknown;
    if (path === '/api/tax/gst-periods') value = { settings, asOf: '2026-11-07', periods: [period], reviewRequired: false, warnings: [] };
    else if (path === '/api/tax-returns' && !body) value = { taxReturns: [] };
    else if (path.startsWith('/api/tax/gst-preparation')) value = { basis: 'invoice', from: period.periodStart, to: period.periodEnd, baseCurrency: 'NZD', totalSales: '1610.00', totalPurchases: '625.00', gstOnSales: '210.00', gstOnPurchases: '75.00', netGstPosition: '135.00', warnings: [] };
    else if (body) { saved = { ...body, id: '11111111-1111-4111-8111-111111111111', submittedAt: null, irdReference: null, createdAt: '2026-11-07', updatedAt: '2026-11-07' }; value = saved; }
    else value = saved;
    return new Response(JSON.stringify(value), { status: body ? 201 : 200 });
  }));
});
it('labels a superseded filing in the retained list', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const value = path === '/api/tax/gst-periods'
      ? { settings, asOf: '2026-11-07', periods: [], reviewRequired: false, warnings: [] }
      : { taxReturns: [{ id: '11111111-1111-4111-8111-111111111111', returnType: 'GST', status: 'submitted', periodStart: '2026-09-01', periodEnd: '2026-10-31', totalSales: '0.00', totalPurchases: '0.00', gstOnSales: '0.00', gstOnPurchases: '0.00', netGst: '0.00', submittedAt: '2026-11-01T00:00:00.000Z', irdReference: 'MYIR-1', returnData: null, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-11T00:00:00.000Z', supersededAt: '2026-11-11T00:00:00.000Z' }] };
    return new Response(JSON.stringify(value), { status: 200 });
  }));
  render(<MemoryRouter><IRDReportingPage /></MemoryRouter>);
  expect(await screen.findByText(/Filed snapshot superseded/)).toBeInTheDocument();
  expect(screen.queryByText(/Recorded as filed/)).not.toBeInTheDocument();
});
it('opens an explicit ordinary-company worksheet without calculating personal tax bands or posting a return', async () => {
  render(<MemoryRouter><IRDReportingPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Company tax worksheet' }));
  expect(await screen.findByRole('heading', { name: 'Company income tax worksheet' })).toBeInTheDocument();
  expect(screen.getByLabelText('I confirm this is an ordinary NZ company eligible for the 28% rate')).not.toBeChecked();
  expect(writes).toHaveLength(0);
});
function trackScroll() {
  const scrolled: HTMLElement[] = [];
  const spy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {
    scrolled.push(this);
  });
  return { scrolled, spy };
}

it('names the period action apart from Prepare GST worksheet', async () => {
  render(<MemoryRouter><IRDReportingPage /></MemoryRouter>);
  const periodButton = await screen.findByRole('button', { name: /2026-11-01 to 2026-11-30/ });
  expect(periodButton).toHaveAccessibleName('Open worksheet for 2026-11-01 to 2026-11-30');
  expect(periodButton).toHaveTextContent('Open worksheet');
  fireEvent.click(periodButton);
  expect(screen.getByRole('button', { name: 'Prepare GST worksheet' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Prepare GST worksheet' })).not.toBe(periodButton);
});

it('brings the GST worksheet into view when the period action is chosen', async () => {
  const { scrolled, spy } = trackScroll();
  render(<MemoryRouter><IRDReportingPage /></MemoryRouter>);
  scrolled.length = 0;
  fireEvent.click(await screen.findByRole('button', { name: /2026-11-01 to 2026-11-30/ }));
  const worksheet = screen.getByRole('region', { name: 'GST worksheet' });
  expect(scrolled.some((node) => node === worksheet || node.contains(worksheet))).toBe(true);
  spy.mockRestore();
});

it('selects the saved return and brings it into view after a draft is saved', async () => {
  const { scrolled, spy } = trackScroll();
  render(<MemoryRouter><IRDReportingPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /2026-11-01 to 2026-11-30/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Prepare GST worksheet' }));
  await screen.findByText('NZD 135.00');
  fireEvent.click(screen.getByLabelText('I have reviewed the worksheet and bank reconciliation'));
  scrolled.length = 0;
  fireEvent.click(screen.getByRole('button', { name: 'Save GST worksheet draft' }));
  const saved = await screen.findByRole('region', { name: 'Saved GST return' });
  expect(saved).toHaveTextContent('2026-11-01 to 2026-11-30');
  expect(screen.getByRole('button', { name: 'Prepare a new draft from current books' })).toBeInTheDocument();
  expect(scrolled.some((node) => node === saved || node.contains(saved))).toBe(true);
  spy.mockRestore();
});

it('retains the server-generated November due exception and exact figures in a saved preparation record', async () => {
  render(<MemoryRouter><IRDReportingPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Open worksheet for 2026-11-01 to 2026-11-30' }));
  expect(screen.getByLabelText('GST due date (confirm in myIR)')).toHaveValue('2027-01-15');
  expect(screen.getByLabelText('Registered GST basis')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Prepare GST worksheet' }));
  await screen.findByText('NZD 135.00');
  fireEvent.click(screen.getByLabelText('I have reviewed the worksheet and bank reconciliation'));
  fireEvent.click(screen.getByRole('button', { name: 'Save GST worksheet draft' }));
  await waitFor(() => expect(writes.find(write => write.path === '/api/tax-returns')?.body).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-11-30', netGst: '135.00', returnData: { preparation: { basis: 'invoice', baseCurrency: 'NZD', dueDate: '2027-01-15' } } }));
  expect(await screen.findByRole('status')).toHaveTextContent('GST draft saved and reloaded');
});
