import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { NavigationContext } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import { gstWorkspaceApi } from '@/features/reports/api/gstWorkspaceApi';
import { shareGstMyIrCsv } from '@/features/reports/model/gstMyIrCsvShare';
import { GstMyIrSheet } from './GstMyIrSheet';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/features/reports/api/gstWorkspaceApi', () => ({ gstWorkspaceApi: { myIrSheet: jest.fn() } }));
jest.mock('@/features/reports/model/gstMyIrCsvShare', () => ({ shareGstMyIrCsv: jest.fn() }));

const id = '11111111-1111-4111-8111-111111111111';
const boxes = { '5': '1234.56', '6': '0.00', '7': '1234.56', '8': '161.03', '9': '10.00', '10': '171.03', '11': '115.00', '12': '15.00', '13': '0.00', '14': '15.00', '15': '-156.03' };
const record = {
  id: 'return-1', returnType: 'GST', periodStart: '2026-09-01', periodEnd: '2026-10-31', status: 'submitted', irdReference: 'MYIR-1',
  returnData: {
    gstCalculation: { version: 'gst-ledger-v3', period: { basis: 'payments' }, myIrBoxes: boxes, rounding: { output: '0.01', input: '0.00' }, roundingReviewRequired: false },
    gstReview: { adjustments: [{ kind: 'output', type: 'private_use_output', amount: '10.00', reason: 'Van', sourceReference: 'PU-1' }] },
  },
};
const base = { reversal: false, counterparty: 'Harbour Cafe', description: null, date: '2026-09-04' };
const detail = {
  boxes: Object.keys(boxes).map((box) => ({
    box, drilldown: box === '5' ? { status: 'available', total: '1234.56', note: null, sources: [{ ...base, type: 'payment', id: 'p', reference: 'BANK-1', amount: '1234.56', link: { type: 'payment', id: 'p', invoiceId: id } }] }
      : box === '12' ? { status: 'supporting', supportsBox: '11', total: '115.00', note: null, sources: [{ ...base, type: 'bill', id, reference: 'BILL-1', amount: '115.00', link: { type: 'bill', id } }] }
        : { status: 'unavailable', reason: 'Source detail is unavailable.' },
  })),
};
const parentNavigate = jest.fn();
const navigation = { navigate: jest.fn(), getParent: () => ({ navigate: parentNavigate }) };
const show = (value: unknown = record) => render(<NavigationContext.Provider value={navigation as never}><GstMyIrSheet record={value as never} /></NavigationContext.Provider>);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  jest.mocked(gstWorkspaceApi.myIrSheet).mockResolvedValue(detail as never);
  jest.mocked(shareGstMyIrCsv).mockResolvedValue(undefined);
});

it('shows the saved boxes, rounding and typed adjustments without a request', () => {
  const s = show();
  expect(s.getAllByText(/^Box \d+$/).map((node) => node.props.children.join(''))).toEqual(Object.keys(boxes).map((box) => `Box ${box}`));
  expect(s.getByText('$156.03 refund')).toBeTruthy();
  expect(s.getByText(/output 0\.01, input 0\.00.*not included in Box 9 or Box 13/)).toBeTruthy();
  expect(s.getByText('Box 9: Private use adjustment (GST): Van [PU-1]: $10.00')).toBeTruthy();
  expect(gstWorkspaceApi.myIrSheet).not.toHaveBeenCalled();
});

it('copies one box as a plain decimal, copies all boxes, and confirms both', async () => {
  const s = show();
  fireEvent.press(s.getByLabelText('Copy box 5'));
  expect(await s.findByText('Box 5 copied: 1234.56')).toBeTruthy();
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('1234.56');
  fireEvent.press(s.getByText('Copy all boxes'));
  expect(await s.findByText('All boxes copied')).toBeTruthy();
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(Object.entries(boxes).map(([box, amount]) => `Box ${box}: ${amount}`).join('\n'));
});

it('shows an omitted box as needing confirmation with nothing to copy', () => {
  const s = show({ ...record, returnData: { gstCalculation: { ...record.returnData.gstCalculation, myIrBoxes: { '10': '15.00', '14': '0.00', '15': '15.00' } } } });
  expect(s.getAllByText('Needs confirmation')).toHaveLength(8);
  expect(s.queryByLabelText('Copy box 5')).toBeNull();
});

it('loads sources once and opens the matching record', async () => {
  const s = show();
  fireEvent.press(s.getByLabelText('Show sources for box 5'));
  fireEvent.press(await s.findByLabelText('Open payment received BANK-1, $1,234.56'));
  expect(parentNavigate).toHaveBeenCalledWith('Invoices', { state: { index: 1, routes: [{ name: 'InvoiceList' }, { name: 'InvoiceDetail', params: { invoiceId: id } }] } });
  fireEvent.press(s.getByLabelText('Show sources for box 12'));
  expect(s.getByText(/Box 12 is worked out from Box 11/)).toBeTruthy();
  fireEvent.press(s.getByLabelText('Open bill BILL-1, $115.00'));
  expect(navigation.navigate).toHaveBeenCalledWith('BillDetail', { billId: id });
  fireEvent.press(s.getByLabelText('Show sources for box 9'));
  expect(s.getByText('Source detail is unavailable.')).toBeTruthy();
  expect(gstWorkspaceApi.myIrSheet).toHaveBeenCalledTimes(1);
});

it('shares the saved sheet as CSV and reports a failure', async () => {
  const s = show();
  fireEvent.press(s.getByText('Share CSV'));
  await waitFor(() => expect(shareGstMyIrCsv).toHaveBeenCalledWith(expect.objectContaining({ taxReturnId: 'return-1', filed: true })));
  jest.mocked(shareGstMyIrCsv).mockRejectedValueOnce(new Error('File sharing is not available on this device.'));
  await waitFor(() => { fireEvent.press(s.getByText('Share CSV')); expect(shareGstMyIrCsv).toHaveBeenCalledTimes(2); });
  expect(await s.findByText('File sharing is not available on this device.')).toBeTruthy();
});
