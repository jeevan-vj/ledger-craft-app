import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { GstMyIrSheet } from './GstMyIrSheet';
import { gstMyIrSheetApi } from './gstMyIrSheetApi';

vi.mock('./gstMyIrSheetApi', () => ({ gstMyIrSheetApi: { sheet: vi.fn() } }));
const invoiceId = '11111111-1111-4111-8111-111111111111';
const boxes = { '5': '1234.56', '6': '0.00', '7': '1234.56', '8': '161.03', '9': '10.00', '10': '171.03', '11': '115.00', '12': '15.00', '13': '0.00', '14': '15.00', '15': '-156.03' };
const record = {
  id: 'return-1', returnType: 'GST', periodStart: '2026-09-01', periodEnd: '2026-10-31', status: 'submitted', irdReference: 'MYIR-1',
  returnData: {
    gstCalculation: { version: 'gst-ledger-v3', period: { basis: 'invoice' }, myIrBoxes: boxes, rounding: { output: '0.01', input: '0.00' }, roundingReviewRequired: false },
    gstReview: { adjustments: [{ kind: 'output', type: 'private_use_output', amount: '10.00', reason: '<b>Van</b>', sourceReference: 'PU-1' }] },
  },
};
const source = { type: 'invoice', id: invoiceId, reversal: false, reference: 'INV-1', counterparty: 'Harbour Cafe', description: null, date: '2026-09-04', amount: '1234.56', link: { type: 'invoice', id: invoiceId } };
const detail = {
  boxes: Object.keys(boxes).map((box) => ({
    box, drilldown: box === '5' ? { status: 'available', total: '1234.56', note: null, sources: [source] }
      : box === '8' ? { status: 'supporting', supportsBox: '7', total: '1234.56', note: null, sources: [source] }
        : { status: 'unavailable', reason: 'Source detail is unavailable.' },
  })),
};
const writeText = vi.fn();
const show = (value: unknown = record) => render(<MemoryRouter><GstMyIrSheet record={value as never} /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  vi.mocked(gstMyIrSheetApi.sheet).mockResolvedValue(detail as never);
});

it('shows the saved boxes in myIR order with rounding and typed adjustments as separate lines', () => {
  show();
  const table = screen.getByRole('table', { name: 'GST return boxes for myIR' });
  expect(within(table).getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(Object.keys(boxes).map((box) => `Box ${box}`));
  expect(within(table).getByRole('row', { name: /^Box 15 .*156\.03 refund/ })).toBeInTheDocument();
  expect(screen.getByText(/output \+0\.01, input 0\.00.*not included in Box 9 or Box 13/)).toBeInTheDocument();
  expect(screen.getByText(/Box 9: Private use adjustment \(GST\): <b>Van<\/b> \[PU-1\]/)).toBeInTheDocument();
  expect(gstMyIrSheetApi.sheet).not.toHaveBeenCalled();
});

it('copies one box as a plain decimal, copies all boxes, and confirms both', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Copy box 5' }));
  expect(await screen.findByText('Box 5 copied: 1234.56')).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith('1234.56');
  fireEvent.click(screen.getByRole('button', { name: 'Copy all boxes' }));
  expect(await screen.findByText('All boxes copied')).toBeInTheDocument();
  expect(writeText).toHaveBeenLastCalledWith(Object.entries(boxes).map(([box, amount]) => `Box ${box}: ${amount}`).join('\n'));
});

it('says so when the browser blocks copying', async () => {
  writeText.mockRejectedValue(new Error('denied'));
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Copy box 5' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/Copying is blocked/);
  expect(screen.queryByText(/copied/)).not.toBeInTheDocument();
});

it('shows an omitted box as needing confirmation with nothing to copy', () => {
  show({ ...record, returnData: { gstCalculation: { ...record.returnData.gstCalculation, myIrBoxes: { '10': '15.00', '14': '0.00', '15': '15.00' } } } });
  expect(screen.getByRole('row', { name: /^Box 5 .*Needs confirmation/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Copy box 5' })).not.toBeInTheDocument();
});

it('loads sources once on first use and links them to the record', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Show sources for box 5' }));
  const sources = await screen.findByRole('table', { name: 'Sources for box 5' });
  expect(within(sources).getByRole('link', { name: 'INV-1' })).toHaveAttribute('href', `/invoices/${invoiceId}`);
  expect(sources).toHaveTextContent('Harbour Cafe');
  fireEvent.click(screen.getByRole('button', { name: 'Show sources for box 8' }));
  expect(screen.getByText(/Box 8 is worked out from Box 7/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show sources for box 9' }));
  expect(screen.getByText('Source detail is unavailable.')).toBeInTheDocument();
  expect(gstMyIrSheetApi.sheet).toHaveBeenCalledTimes(1);
  expect(gstMyIrSheetApi.sheet).toHaveBeenCalledWith('return-1');
});

it('offers a retry when sources cannot be loaded', async () => {
  vi.mocked(gstMyIrSheetApi.sheet).mockRejectedValueOnce(new Error('Offline'));
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Show sources for box 5' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Offline');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('table', { name: 'Sources for box 5' })).toBeInTheDocument();
});

it('downloads the filed snapshot as CSV without asking the server for figures', async () => {
  let blob: Blob | undefined; let filename = '';
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (value: Blob) => { blob = value; return 'blob:gst'; } });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { filename = this.download; });
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
  await waitFor(() => expect(filename).toBe('GST-myIR-2026-09-01-to-2026-10-31-filed.csv'));
  const text = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob!); });
  expect(text).toContain('"5","Total sales and income, including GST and zero-rated supplies","1234.56"');
  expect(gstMyIrSheetApi.sheet).not.toHaveBeenCalled();
  click.mockRestore();
});
