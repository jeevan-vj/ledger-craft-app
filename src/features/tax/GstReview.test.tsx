import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GstReturnReview } from '@ledgercraft/contracts';
import GstReminderUnsubscribePage from './GstReminderUnsubscribePage';
import { GstSavedReturn } from './GstSavedReturn';
import { GstWorkflowSettings } from './GstWorkflowSettings';
import { gstReminderApi, gstReviewApi } from './gstReviewApi';
import { gstSettingsApi } from './gstSettingsApi';

vi.mock('./gstReviewApi', () => ({
  gstReviewApi: { review: vi.fn(), send: vi.fn(), approve: vi.fn(), returnToPrepared: vi.fn(), settings: vi.fn(), saveSettings: vi.fn() },
  gstReminderApi: { settings: vi.fn(), saveSettings: vi.fn(), preference: vi.fn(), savePreference: vi.fn(), unsubscribeStatus: vi.fn(), unsubscribe: vi.fn() },
}));
vi.mock('./gstSettingsApi', () => ({ gstSettingsApi: { file: vi.fn(), recalculation: vi.fn(), reopen: vi.fn() } }));
vi.mock('./gstCorrectionApi', () => ({ gstCorrectionApi: { list: vi.fn(async () => ({ corrections: [] })), create: vi.fn(), resolve: vi.fn() } }));
vi.mock('./export/gstReturnPdf', () => ({ downloadGstReturnPdf: vi.fn() }));

const record = { id: 'return', returnType: 'GST', periodStart: '2026-06-01', periodEnd: '2026-07-31', status: 'draft', totalSales: '0.00', totalPurchases: '0.00', gstOnSales: '0.00', gstOnPurchases: '0.00', netGst: '0.00', irdReference: null, returnData: { gstCalculation: { version: 'gst-ledger-v2', fingerprint: 'hash', warnings: [], sourceCounts: {}, myIrBoxes: {} } } };
const review = (patch: Partial<GstReturnReview> = {}): GstReturnReview => ({ taxReturnId: 'return', required: true, state: 'prepared', canSend: true, canApprove: false, canReturn: false, events: [], ...patch });
const inReview = review({ state: 'sent_for_review', canSend: false, canApprove: true, canReturn: true });
const approved = review({ state: 'approved', canSend: false, canReturn: true, events: [{ id: 'event', action: 'approve', actorId: 'user', actorName: 'Aroha Accountant', note: 'Checked box 11', createdAt: '2026-08-02T00:00:00.000Z' }] });

const show = (canWrite = true) => render(<GstSavedReturn value={record as never} canWrite={canWrite} onFiled={vi.fn()} timeZone="Pacific/Auckland" />);
function confirmFiling() {
  fireEvent.change(screen.getByLabelText('myIR confirmation reference'), { target: { value: 'MYIR-1' } });
  fireEvent.click(screen.getByLabelText('I have already filed this return separately in myIR'));
}
const fileButton = () => screen.getByRole('button', { name: 'Record existing myIR filing' });

beforeEach(() => vi.resetAllMocks());

describe('GST return review', () => {
  beforeEach(async () => {
    const { gstCorrectionApi } = await import('./gstCorrectionApi');
    vi.mocked(gstCorrectionApi.list).mockResolvedValue({ corrections: [] } as never);
  });

  it('shows nothing and leaves filing available while review is off', async () => {
    vi.mocked(gstReviewApi.review).mockResolvedValue(review({ required: false, canSend: false }));
    show();
    await waitFor(() => expect(gstReviewApi.review).toHaveBeenCalledWith('return'));
    confirmFiling();
    expect(screen.queryByRole('region', { name: 'Accountant review' })).not.toBeInTheDocument();
    expect(fileButton()).toBeEnabled();
  });

  it('blocks filing until the return is sent and approved', async () => {
    vi.mocked(gstReviewApi.review).mockResolvedValue(review());
    vi.mocked(gstReviewApi.send).mockResolvedValue(inReview);
    vi.mocked(gstReviewApi.approve).mockResolvedValue(approved);
    show();
    fireEvent.change(await screen.findByLabelText('Review note (optional)'), { target: { value: 'Ready' } });
    confirmFiling();
    expect(fileButton()).toBeDisabled();
    expect(screen.getByText('Filing cannot be recorded until this return is approved.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await screen.findByText('Sent for review');
    expect(gstReviewApi.send).toHaveBeenCalledWith('return', 'Ready');
    expect(fileButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve return' }));
    await screen.findByText('Approved');
    expect(fileButton()).toBeEnabled();
    expect(screen.getByText(/by Aroha Accountant/)).toBeInTheDocument();
    expect(screen.getByText('Checked box 11')).toBeInTheDocument();
  });

  it('needs a note to return work, and keeps the state when the server refuses', async () => {
    vi.mocked(gstReviewApi.review).mockResolvedValue(inReview);
    vi.mocked(gstReviewApi.returnToPrepared).mockRejectedValue(new Error('This return has moved on.'));
    show();
    const button = await screen.findByRole('button', { name: 'Return to prepared' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Review note (required to return it)'), { target: { value: 'Box 11 is wrong' } });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('This return has moved on.');
    expect(screen.getByText('Sent for review')).toBeInTheDocument();
    expect(gstReviewApi.returnToPrepared).toHaveBeenCalledWith('return', 'Box 11 is wrong');
  });

  it('gives a read-only person the state without any action', async () => {
    vi.mocked(gstReviewApi.review).mockResolvedValue(review({ state: 'sent_for_review', canSend: false }));
    show(false);
    expect(await screen.findByText('Sent for review')).toBeInTheDocument();
    for (const name of ['Send for review', 'Approve return', 'Return to prepared']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('shows the server message and reloads the review when approval was lost before filing', async () => {
    vi.mocked(gstReviewApi.review).mockResolvedValueOnce(approved).mockResolvedValue(review());
    vi.mocked(gstSettingsApi.file).mockRejectedValue(new Error('An accountant, owner or admin must approve this return first.'));
    show();
    await screen.findByText('Approved');
    confirmFiling();
    fireEvent.click(fileButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('must approve this return first');
    expect(await screen.findByRole('button', { name: 'Send for review' })).toBeInTheDocument();
    expect(fileButton()).toBeDisabled();
  });
});

describe('GST review and reminder settings', () => {
  beforeEach(() => {
    vi.mocked(gstReviewApi.settings).mockResolvedValue({ requireAccountantReview: false });
    vi.mocked(gstReminderApi.settings).mockResolvedValue({ enabled: true, emailAvailable: true, warnings: [] });
    vi.mocked(gstReminderApi.preference).mockResolvedValue({ optOut: false, receivesReminders: true });
  });

  it('saves each company switch on its own', async () => {
    vi.mocked(gstReviewApi.saveSettings).mockResolvedValue({ requireAccountantReview: true });
    vi.mocked(gstReminderApi.saveSettings).mockResolvedValue({ enabled: false, emailAvailable: true, warnings: [] });
    render(<GstWorkflowSettings canWrite />);
    fireEvent.click(await screen.findByLabelText('Require approval before a myIR filing is recorded'));
    expect(await screen.findByRole('status')).toHaveTextContent('Review is now required');
    expect(gstReviewApi.saveSettings).toHaveBeenCalledWith(true);
    expect(gstReminderApi.saveSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Email reminders 7 days and 1 day before each GST due date'));
    expect(await screen.findByText('GST reminders are off')).toBeInTheDocument();
    expect(gstReminderApi.saveSettings).toHaveBeenCalledWith(false);
  });

  it('lets an accountant change only their own reminders', async () => {
    vi.mocked(gstReminderApi.savePreference).mockResolvedValue({ optOut: true, receivesReminders: true });
    render(<GstWorkflowSettings canWrite={false} />);
    expect(await screen.findByLabelText('Require approval before a myIR filing is recorded')).toBeDisabled();
    expect(screen.getByLabelText('Email reminders 7 days and 1 day before each GST due date')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Send GST reminders to me'));
    await waitFor(() => expect(screen.getByLabelText('Send GST reminders to me')).not.toBeChecked());
    expect(gstReminderApi.savePreference).toHaveBeenCalledWith(true);
  });

  it('offers a retry when settings cannot be loaded', async () => {
    vi.mocked(gstReviewApi.settings).mockRejectedValueOnce(new Error('offline'));
    render(<GstWorkflowSettings canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry review and reminder settings' }));
    expect(await screen.findByLabelText('Require approval before a myIR filing is recorded')).toBeEnabled();
  });
});

describe('GST reminder unsubscribe page', () => {
  const open = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/gst-reminders/unsubscribe/signed-token']}><Routes><Route path="/gst-reminders/unsubscribe/:token" element={<GstReminderUnsubscribePage />} /></Routes></MemoryRouter></QueryClientProvider>);

  it('changes nothing until the person confirms', async () => {
    vi.mocked(gstReminderApi.unsubscribeStatus).mockResolvedValue({ organisationName: 'Kauri Ltd', optOut: false });
    vi.mocked(gstReminderApi.unsubscribe).mockResolvedValue({ organisationName: 'Kauri Ltd', optOut: true });
    open();
    const button = await screen.findByRole('button', { name: 'Unsubscribe' });
    expect(gstReminderApi.unsubscribe).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(await screen.findByText('You will not receive GST reminder emails for Kauri Ltd.')).toBeInTheDocument();
    expect(gstReminderApi.unsubscribe).toHaveBeenCalledWith('signed-token');
  });

  it('says so when the link does not work', async () => {
    vi.mocked(gstReminderApi.unsubscribeStatus).mockRejectedValue(new Error('invalid'));
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('This unsubscribe link could not be used.');
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument();
  });
});
