import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GstSavedReturn } from './GstSavedReturn';
import { gstCorrectionApi } from './gstCorrectionApi';
import { gstSettingsApi } from './gstSettingsApi';
vi.mock('./gstSettingsApi', () => ({ gstSettingsApi: { file: vi.fn(), recalculation: vi.fn(), reopen: vi.fn() } }));
vi.mock('./gstCorrectionApi', () => ({ gstCorrectionApi: { list: vi.fn(async () => ({ corrections: [] })), create: vi.fn(), resolve: vi.fn() } }));
vi.mock('./export/gstReturnPdf', () => ({ downloadGstReturnPdf: vi.fn() }));
const value = { id: 'return', returnType: 'GST', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'draft', totalSales: '1610.00', totalPurchases: '625.00', gstOnSales: '210.00', gstOnPurchases: '75.00', netGst: '135.00', irdReference: null, returnData: { preparation: { basis: 'hybrid', dueDate: '2027-01-15', baseCurrency: 'NZD' }, gstCalculation: { version: 'gst-ledger-v2', fingerprint: 'hash', warnings: [], sourceCounts: {}, myIrBoxes: {} } } };
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

function openFilingForm() {
  fireEvent.change(screen.getByLabelText('myIR confirmation reference'), { target: { value: 'MYIR-0123' } });
  fireEvent.click(screen.getByLabelText('I have already filed this return separately in myIR'));
}

it('keeps recording a filing unavailable while the period end is after the organisation today, before 1pm NZDT', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:30 NZDT on 2026-12-02. UTC is still 2026-12-01, so a UTC date would be the previous day.
  vi.setSystemTime(new Date('2026-12-01T23:30:00.000Z'));
  render(<GstSavedReturn value={{ ...value, periodStart: '2026-12-01', periodEnd: '2027-01-31' } as never} onFiled={vi.fn()} timeZone="Pacific/Auckland" />);
  openFilingForm();
  expect(screen.getByRole('button', { name: 'Record existing myIR filing' })).toBeDisabled();
  expect(screen.getByText(/This period ends on 2027-01-31/)).toBeInTheDocument();
  expect(screen.getByText(/Today in the organisation's timezone is 2026-12-02/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Record existing myIR filing' }));
  expect(gstSettingsApi.file).not.toHaveBeenCalled();
});

it('keeps recording a filing unavailable on the period end date when that date is still today in New Zealand, before 1pm NZDT', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 00:30 NZDT on 2026-12-02. The UTC calendar date is still 2026-12-01.
  vi.setSystemTime(new Date('2026-12-01T11:30:00.000Z'));
  render(<GstSavedReturn value={{ ...value, periodStart: '2026-11-01', periodEnd: '2026-12-02' } as never} onFiled={vi.fn()} timeZone="Pacific/Auckland" />);
  openFilingForm();
  expect(screen.getByRole('button', { name: 'Record existing myIR filing' })).toBeDisabled();
  expect(screen.getByText(/Today in the organisation's timezone is 2026-12-02/)).toBeInTheDocument();
  expect(gstSettingsApi.file).not.toHaveBeenCalled();
});

it('uses the Auckland day when the organisation timezone cannot be read', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T11:30:00.000Z'));
  render(<GstSavedReturn value={{ ...value, periodStart: '2026-12-01', periodEnd: '2027-01-31' } as never} onFiled={vi.fn()} timeZone="Not/AZone" />);
  expect(screen.getByText(/Today in the organisation's timezone is 2026-12-02/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Record existing myIR filing' })).toBeDisabled();
});

it('allows recording a filing once the period end is before the organisation today, even before 1pm NZDT', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 00:30 NZDT on 2026-12-02. UTC is still the period end date, 2026-12-01.
  vi.setSystemTime(new Date('2026-12-01T11:30:00.000Z'));
  render(<GstSavedReturn value={{ ...value, periodStart: '2026-11-01', periodEnd: '2026-12-01' } as never} onFiled={vi.fn()} timeZone="Pacific/Auckland" />);
  openFilingForm();
  expect(screen.getByRole('button', { name: 'Record existing myIR filing' })).toBeEnabled();
  expect(screen.queryByText(/Today in the organisation's timezone is/)).not.toBeInTheDocument();
});

it('keeps filing blocked when prior-period corrections cannot be loaded', async () => {
  vi.mocked(gstCorrectionApi.list).mockRejectedValueOnce(new Error('Corrections unavailable'));
  render(<GstSavedReturn value={value as never} onFiled={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Filing stays blocked/);
  fireEvent.change(screen.getByLabelText('myIR confirmation reference'), { target: { value: 'MYIR-0123' } });
  fireEvent.click(screen.getByLabelText('I have already filed this return separately in myIR'));
  expect(screen.getByRole('button', { name: 'Record existing myIR filing' })).toBeDisabled();
});
it('records an external myIR filing only after explicit confirmation, preserving exact saved figures', async () => {
  vi.mocked(gstSettingsApi.file).mockResolvedValue({ ...value, status: 'submitted', irdReference: 'MYIR-0123' } as never);
  const onFiled = vi.fn(); render(<GstSavedReturn value={value as never} onFiled={onFiled} />);
  expect(screen.getByText('NZD 135.00')).toBeInTheDocument();
  expect(screen.getByText('Hybrid basis')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Record existing myIR filing' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('myIR confirmation reference'), { target: { value: 'MYIR-0123' } });
  fireEvent.click(screen.getByLabelText('I have already filed this return separately in myIR'));
  fireEvent.click(screen.getByRole('button', { name: 'Record existing myIR filing' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Existing myIR filing recorded');
  expect(gstSettingsApi.file).toHaveBeenCalledWith('return', 'MYIR-0123');
  expect(onFiled).toHaveBeenCalled();
});
it('requires a rounding acknowledgement before recording a filing when the difference is over $1', async () => {
  const calculation = { version: 'gst-ledger-v3', fingerprint: 'hash', warnings: [], sourceCounts: {}, myIrBoxes: { '9': '0.00' }, rounding: { output: '-1.20', input: '0.00' }, roundingReviewRequired: true };
  vi.mocked(gstSettingsApi.file).mockResolvedValue({ ...value, status: 'submitted', irdReference: 'MYIR-ROUND' } as never);
  render(<GstSavedReturn value={{ ...value, returnData: { ...value.returnData, gstCalculation: calculation } } as never} onFiled={vi.fn()} />);
  expect(screen.getByText(/output -1.20, input 0.00/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('myIR confirmation reference'), { target: { value: 'MYIR-ROUND' } });
  fireEvent.click(screen.getByLabelText('I have already filed this return separately in myIR'));
  expect(screen.getByRole('button', { name: 'Record existing myIR filing' })).toBeDisabled();
  fireEvent.click(screen.getByLabelText('I have reviewed the rounding difference'));
  fireEvent.click(screen.getByRole('button', { name: 'Record existing myIR filing' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Existing myIR filing recorded');
  expect(gstSettingsApi.file).toHaveBeenCalledWith('return', 'MYIR-ROUND', true);
});
it('keeps a filed snapshot read-only and shows its actual confirmation reference', () => {
  render(<GstSavedReturn value={{ ...value, status: 'submitted', irdReference: 'MYIR-SAVED' } as never} onFiled={vi.fn()} />);
  expect(screen.getByText('MYIR-SAVED')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Record existing myIR filing' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download GST record PDF' })).toBeInTheDocument();
});

it('previews changed books with original settings beside the immutable filed values', async () => {
  vi.mocked(gstSettingsApi.recalculation).mockResolvedValue({ recorded: { ...value, status: 'submitted' }, current: { basis: 'hybrid', totalSales: '1500.00', totalPurchases: '625.00', gstOnSales: '205.00', gstOnPurchases: '75.00', netGstPosition: '130.00', warnings: ['Review the newly changed source records.'] }, difference: { totalSales: '-110.00', totalPurchases: '0.00', gstOnSales: '-5.00', gstOnPurchases: '0.00', netGst: '-5.00' }, settingsChanged: true } as never);
  render(<GstSavedReturn value={{ ...value, status: 'submitted', irdReference: 'MYIR-SAVED' } as never} onFiled={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Preview current books using original settings' }));
  expect(await screen.findByText('NZD 130.00')).toBeInTheDocument();
  expect(screen.getByText('NZD 135.00')).toBeInTheDocument();
  expect(screen.getByText('NZD -5.00')).toBeInTheDocument();
  expect(screen.getByText(/registered choices have changed/)).toBeInTheDocument();
  expect(gstSettingsApi.file).not.toHaveBeenCalled();
});
it('keeps original mapping warnings visible when viewing a saved return', () => {
  render(<GstSavedReturn value={{ ...value, returnData: { ...value.returnData, gstCalculation: { version: 'gst-ledger-v2', fingerprint: 'hash', sourceCounts: {}, myIrBoxes: {}, mappingStatus: 'requires_confirmation', warnings: ['Box 11 needs confirmation from the supporting purchase records.'] } } } as never} onFiled={vi.fn()} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Box 11 needs confirmation');
});

it('does not invent a basis or offer filing for an unverified legacy draft', () => {
  const prepare = vi.fn();
  render(<GstSavedReturn value={{ ...value, returnData: null } as never} onFiled={vi.fn()} onPrepareNew={prepare} />);
  expect(screen.getByText('Original GST basis not recorded')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('no verified source snapshot');
  expect(screen.queryByRole('button', { name: 'Record existing myIR filing' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Prepare a new draft from current books' }));
  expect(prepare).toHaveBeenCalled();
  expect(gstSettingsApi.file).not.toHaveBeenCalled();
});
it('asks an owner for a reason before reopening a filed snapshot', async () => {
  vi.mocked(gstSettingsApi.reopen).mockResolvedValue({ ...value, status: 'submitted', irdReference: 'MYIR-SAVED', supersededAt: '2026-11-11T00:00:00.000Z', reopenReason: 'Correct the October invoice' } as never);
  render(<GstSavedReturn value={{ ...value, status: 'submitted', irdReference: 'MYIR-SAVED' } as never} onFiled={vi.fn()} canReopen />);
  expect(screen.queryByRole('button', { name: 'Reopen filed period' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reason for reopening'), { target: { value: 'Correct the October invoice' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reopen filed period' }));
  expect(await screen.findByRole('status')).toHaveTextContent('This filed snapshot was superseded: Correct the October invoice');
  expect(gstSettingsApi.reopen).toHaveBeenCalledWith('return', 'Correct the October invoice');
});
it('hides reopen from people who cannot administer the company', () => {
  render(<GstSavedReturn value={{ ...value, status: 'submitted', irdReference: 'MYIR-SAVED' } as never} onFiled={vi.fn()} canReopen={false} />);
  expect(screen.queryByRole('button', { name: 'Reopen filed period' })).not.toBeInTheDocument();
});
it('keeps filing and new-draft writes unavailable for read-only viewers', () => {
  render(<GstSavedReturn value={value as never} onFiled={vi.fn()} onPrepareNew={vi.fn()} canWrite={false} />);
  expect(screen.queryByRole('button', { name: 'Record existing myIR filing' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Prepare a new draft from current books' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download GST record PDF' })).toBeInTheDocument();
});

it('shows the saved myIR boxes up front so Box 11 is the claimable figure, not total purchases', () => {
  render(<GstSavedReturn value={{ ...value, totalPurchases: '135.00', returnData: { ...value.returnData, gstCalculation: { ...value.returnData.gstCalculation, myIrBoxes: { '10': '525.00', '11': '115.00', '12': '15.00', '14': '15.00', '15': '510.00' } } } } as never} onFiled={vi.fn()} />);
  expect(screen.getByRole('row', { name: /^Box 11 .*115\.00/ })).toBeVisible();
  expect(screen.getByText(/All purchases including GST, including exempt/)).toBeInTheDocument();
});
