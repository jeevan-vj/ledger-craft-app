import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { gstReviewApi } from '@/features/reports/api/gstReviewApi';
import { gstWorkspaceApi } from '@/features/reports/api/gstWorkspaceApi';
import { GstReturnDetail } from './GstReturnDetail';
import { GstWorkflowSettings } from './GstWorkflowSettings';

jest.mock('@/features/reports/api/gstReviewApi', () => ({ gstReviewApi: { review: jest.fn(), send: jest.fn(), approve: jest.fn(), returnToPrepared: jest.fn(), settings: jest.fn(), saveSettings: jest.fn(), reminders: jest.fn(), saveReminders: jest.fn(), preference: jest.fn(), savePreference: jest.fn() } }));
jest.mock('@/features/reports/api/gstWorkspaceApi', () => ({ gstWorkspaceApi: { fileReturn: jest.fn(), reopen: jest.fn() } }));
jest.mock('@/features/reports/model/gstReturnDocument', () => ({ shareGstReturn: jest.fn() }));
jest.mock('./GstMyIrSheet', () => ({ GstMyIrSheet: () => null }));

const saved = { id: 'return-1', returnType: 'GST', status: 'draft', periodStart: '2026-06-01', periodEnd: '2026-07-31', totalSales: '0.00', totalPurchases: '0.00', gstOnSales: '0.00', gstOnPurchases: '0.00', netGst: '0.00', irdReference: null, returnData: {} };
const review = (patch: object = {}) => ({ taxReturnId: 'return-1', required: true, state: 'prepared', canSend: true, canApprove: false, canReturn: false, events: [], ...patch }) as never;
const inReview = review({ state: 'sent_for_review', canSend: false, canApprove: true, canReturn: true });
const approved = review({ state: 'approved', canSend: false, canReturn: true, events: [{ id: 'event', action: 'approve', actorId: 'user', actorName: 'Aroha Accountant', note: null, createdAt: '2026-08-02T00:00:00.000Z' }] });
const show = () => render(<GstReturnDetail initial={saved as never} canFile onFiled={async () => undefined} />);
async function tryToFile(screen: ReturnType<typeof show>) {
  fireEvent.changeText(screen.getByLabelText('myIR confirmation reference'), 'MYIR-1');
  fireEvent(screen.getByLabelText('Confirm this return was filed externally in myIR'), 'valueChange', true);
  fireEvent.press(screen.getByText('Record external filing'));
}
// Reset only this file's API mocks. resetAllMocks also clears React Native's own native-component
// mock, and Switch then loads as undefined.
beforeEach(() => [...Object.values(gstReviewApi), ...Object.values(gstWorkspaceApi)].forEach((mock) => jest.mocked(mock as jest.Mock).mockReset()));

it('leaves filing as it was while review is off', async () => {
  jest.mocked(gstReviewApi.review).mockResolvedValue(review({ required: false, canSend: false }));
  jest.mocked(gstWorkspaceApi.fileReturn).mockResolvedValue({ ...saved, status: 'submitted', irdReference: 'MYIR-1' } as never);
  const screen = show();
  await waitFor(() => expect(gstReviewApi.review).toHaveBeenCalledWith('return-1'));
  expect(screen.queryByText(/Accountant review/)).toBeNull();
  await tryToFile(screen);
  expect(await screen.findByText('Filed externally · MYIR-1')).toBeTruthy();
});

it('blocks filing until the return is sent and approved', async () => {
  jest.mocked(gstReviewApi.review).mockResolvedValue(review());
  jest.mocked(gstReviewApi.send).mockResolvedValue(inReview);
  jest.mocked(gstReviewApi.approve).mockResolvedValue(approved);
  const screen = show();
  expect(await screen.findByText('Accountant review: Prepared')).toBeTruthy();
  expect(screen.getByText('Filing cannot be recorded until this return is approved.')).toBeTruthy();
  await tryToFile(screen);
  expect(gstWorkspaceApi.fileReturn).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Send for review'));
  expect(await screen.findByText('Accountant review: Sent for review')).toBeTruthy();
  fireEvent.press(screen.getByText('Approve return'));
  expect(await screen.findByText('Accountant review: Approved')).toBeTruthy();
  expect(screen.queryByText('Filing cannot be recorded until this return is approved.')).toBeNull();
  expect(screen.getByText(/by Aroha Accountant/)).toBeTruthy();
});

it('needs a note to return work', async () => {
  jest.mocked(gstReviewApi.review).mockResolvedValue(inReview);
  jest.mocked(gstReviewApi.returnToPrepared).mockResolvedValue(review());
  const screen = show();
  fireEvent.press(await screen.findByText('Return to prepared'));
  expect(gstReviewApi.returnToPrepared).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Review note (required to return it)'), 'Box 11 is wrong');
  fireEvent.press(screen.getByText('Return to prepared'));
  expect(await screen.findByText('Accountant review: Prepared')).toBeTruthy();
  expect(gstReviewApi.returnToPrepared).toHaveBeenCalledWith('return-1', 'Box 11 is wrong');
});

it('shows the server message and reloads the review when approval was lost before filing', async () => {
  jest.mocked(gstReviewApi.review).mockResolvedValueOnce(approved).mockResolvedValue(review());
  jest.mocked(gstWorkspaceApi.fileReturn).mockRejectedValue(new Error('Approve this return first.'));
  const screen = show();
  await screen.findByText('Accountant review: Approved');
  await tryToFile(screen);
  expect(await screen.findByText('Approve this return first.')).toBeTruthy();
  expect(await screen.findByText('Accountant review: Prepared')).toBeTruthy();
});

it('saves company switches for an owner and only the personal choice for an accountant', async () => {
  jest.mocked(gstReviewApi.settings).mockResolvedValue({ requireAccountantReview: false });
  jest.mocked(gstReviewApi.reminders).mockResolvedValue({ enabled: true, emailAvailable: true, warnings: [] });
  jest.mocked(gstReviewApi.preference).mockResolvedValue({ optOut: false, receivesReminders: true });
  jest.mocked(gstReviewApi.saveSettings).mockResolvedValue({ requireAccountantReview: true });
  jest.mocked(gstReviewApi.saveReminders).mockResolvedValue({ enabled: false, emailAvailable: true, warnings: [] });
  jest.mocked(gstReviewApi.savePreference).mockResolvedValue({ optOut: true, receivesReminders: true });
  const labels = { review: 'Require approval before a myIR filing is recorded', reminders: 'Email reminders 7 days and 1 day before each GST due date', mine: 'Send GST reminders to me' };
  const owner = render(<GstWorkflowSettings canWrite />);
  fireEvent(await owner.findByLabelText(labels.review), 'valueChange', true);
  await waitFor(() => expect(owner.getByLabelText(labels.review).props.value).toBe(true));
  fireEvent(owner.getByLabelText(labels.reminders), 'valueChange', false);
  await waitFor(() => expect(owner.getByLabelText(labels.reminders).props.value).toBe(false));
  expect(gstReviewApi.saveSettings).toHaveBeenCalledWith(true);
  expect(gstReviewApi.saveReminders).toHaveBeenCalledWith(false);
  owner.unmount();
  const accountant = render(<GstWorkflowSettings canWrite={false} />);
  expect((await accountant.findByLabelText(labels.review)).props.disabled).toBe(true);
  fireEvent(accountant.getByLabelText(labels.mine), 'valueChange', false);
  await waitFor(() => expect(accountant.getByLabelText(labels.mine).props.value).toBe(false));
  expect(gstReviewApi.savePreference).toHaveBeenCalledWith(true);
});
