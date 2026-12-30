import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ScrollView, StyleSheet } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RETAINED_EARNINGS_ROW_ID } from '@ledgercraft/contracts';
import ReportsScreen from './ReportsScreen';
import { useStore } from '@/store';
import { shareClosePack } from '@/features/reports/model/closePackShare';
import { reportsApi, type FinancialReport } from '@/features/reports/api/reportsApi';

jest.mock('@/features/reports/model/closePackShare',()=>({shareClosePack:jest.fn().mockResolvedValue(undefined)}));
jest.mock('@/components/reports/GstWorkspacePanel', () => ({ GstWorkspacePanel: () => null }));

jest.mock('@/features/reports/api/reportsApi', () => ({
  reportsApi: { financial: jest.fn(),generalLedger:jest.fn().mockResolvedValue({lines:[]}),options:jest.fn().mockResolvedValue({organisationName:'Golden business',today:'2026-10-27',timezone:'Pacific/Auckland',financialYearStartMonth:4,financialYearStartDay:1,gstPeriod:null,accounts:[],customers:[],vendors:[]}) },
}));

jest.mock('@/hooks/useTabScreenInsets', () => ({
  useTabScreenInsets: () => ({ bottomPadding: 100 }),
}));

jest.mock('@/features/reports/model/financialReportShare',()=>({shareFinancialReport:jest.fn().mockResolvedValue(undefined)}));

const accountRow = {
  accountId: '11111111-1111-4111-8111-111111111111',
  accountNumber: '1200',
  accountName: 'Accounts Receivable',
  accountClass: 'asset' as const,
  debit: '230.00',
  credit: '230.00',
  balance: '0.00',
};

const report: FinancialReport = {
  meta: { from: '2026-01-01', to: '2026-12-31', basis: 'accrual', baseCurrency: 'NZD', generatedAt: '2026-10-25T00:00:00.000Z' },
  trialBalance: { rows: [{ ...accountRow, openingDebit: '0.00', openingCredit: '0.00', closingDebit: '0.00', closingCredit: '0.00' }], totalDebits: '230.00', totalCredits: '230.00', balanced: true },
  profitLoss: { rows: [], revenue: '200.00', expenses: '100.00', netIncome: '100.00' },
  balanceSheet: { rows: [], assets: '0.00', liabilities: '0.00', equity: '0.00', balanced: true },
  cashFlow: { rows: [], openingCash: '0.00', inflows: '230.00', outflows: '115.00', netCashFlow: '115.00', closingCash: '115.00' },
  receivablesAging: { total: '0.00', current: '0.00', days1To30: '0.00', days31To60: '0.00', days61To90: '0.00', over90: '0.00', items: [] },
  payablesAging: { total: '0.00', current: '0.00', days1To30: '0.00', days31To60: '0.00', days61To90: '0.00', over90: '0.00', items: [] },
  salesSummary:{subtotal:'0.00',tax:'0.00',total:'0.00',paid:'0.00',outstanding:'0.00'},purchaseSummary:{subtotal:'0.00',tax:'0.00',total:'0.00',paid:'0.00',outstanding:'0.00'},comparison:null,
  taxSummary: {
    basis:'invoice',foreignCurrencyDocumentsExcluded:0,warnings:[],
    collected: '30.00', paid: '45.00', netPayable: '-15.00',
    outputGst: '30.00', inputGst: '45.00', netGst: '-15.00', position: 'refundable',
    gstAccounts: [], keyAccounts: [],
  },
};

const clients: QueryClient[] = [];
afterEach(() => { for (const client of clients.splice(0)) client.clear(); });
function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  return render(<QueryClientProvider client={client}><ReportsScreen /></QueryClientProvider>);
}

describe('mobile GST report', () => {
  beforeEach(() => {
    (reportsApi.financial as jest.Mock).mockResolvedValue(report);
  });

  it('shows output, input, and a positive refundable amount using the server position', async () => {
    const screen = renderScreen();
    expect(await screen.findByText('GST return (IRD)')).toBeTruthy();
    expect(screen.getByText('Output GST (sales)')).toBeTruthy();
    expect(screen.getByText('Input GST (purchases & expenses)')).toBeTruthy();
    expect(screen.getByText('Net GST refundable from IRD')).toBeTruthy();
    expect(screen.getByText('$30.00')).toBeTruthy();
    expect(screen.getByText('$45.00')).toBeTruthy();
    expect(screen.getByText('$15.00')).toBeTruthy();
    expect(screen.queryByText('-$15.00')).toBeNull();
  });

  it.each([
    ['payable', '15.00', 'Net GST payable to IRD'],
    ['nil', '0.00', 'No GST payable or refundable'],
  ] as const)('shows the %s GST position label', async (position, netGst, expectedLabel) => {
    (reportsApi.financial as jest.Mock).mockResolvedValue({
      ...report,
      taxSummary: {
        ...report.taxSummary,
        netGst,
        position,
      },
    });

    const screen = renderScreen();
    expect(await screen.findByText(expectedLabel)).toBeTruthy();
  });

  it('labels GST as invoice basis and shows foreign-currency warnings', async () => {
    (reportsApi.financial as jest.Mock).mockResolvedValue({
      ...report,
      taxSummary: { ...report.taxSummary, basis: 'invoice', foreignCurrencyDocumentsExcluded: 1, warnings: ['1 foreign-currency document(s) excluded from GST'] },
    });
    const screen = renderScreen();
    expect(await screen.findByText('GST calculated on the invoice basis')).toBeTruthy();
    expect(screen.getByText('1 foreign-currency document(s) excluded from GST')).toBeTruthy();
  });
});
it('shows unallocated posted receivables without inventing a customer aging balance',async()=>{
 jest.mocked(reportsApi.financial).mockResolvedValue({...report,receivablesAging:{...report.receivablesAging,total:'5000.00',unallocatedControl:'5000.00'}} as never);
 const screen=renderScreen();expect(await screen.findByText('Unallocated posted receivables: $5,000.00. Link customer details before aging.')).toBeTruthy();
});
it('offers full report controls, exact account drill-down and native exports',async()=>{
 const screen=renderScreen();
 expect(await screen.findByText('Run financial report')).toBeTruthy();
 expect(screen.getByLabelText('Report start')).toBeTruthy();
 expect(screen.getByLabelText('Comparison start')).toBeTruthy();
 expect(screen.getByText('Monthly columns')).toBeTruthy();
 expect(await screen.findByText('Share PDF')).toBeTruthy();
 expect(screen.getByText('Share CSV')).toBeTruthy();
});

it('passes explicit month columns and comparison dates through to the server',async()=>{
 const screen=renderScreen();await screen.findByText('Share PDF');
 fireEvent.changeText(screen.getByLabelText('Report start'),'2026-04-01');fireEvent.changeText(screen.getByLabelText('Report end'),'2026-04-30');
 fireEvent.changeText(screen.getByLabelText('Comparison start'),'2025-04-01');fireEvent.changeText(screen.getByLabelText('Comparison end'),'2025-04-30');
 fireEvent.press(screen.getByText('Monthly columns'));fireEvent.press(screen.getByText('Run financial report'));
 await waitFor(()=>expect(reportsApi.financial).toHaveBeenLastCalledWith(expect.objectContaining({from:'2026-04-01',to:'2026-04-30',columns:'month',comparisonFrom:'2025-04-01',comparisonTo:'2025-04-30'})));
});

it('drills closing account balances through carried posted history, with no amount recomputation',async()=>{
 const screen=renderScreen();await screen.findByText('Share PDF');fireEvent.press(screen.getByText('Trial balance'));
 fireEvent.press(screen.getByLabelText('View Accounts Receivable journal lines'));
 await waitFor(()=>expect(reportsApi.generalLedger).toHaveBeenCalledWith(expect.objectContaining({from:'0001-01-01',accountIds:[accountRow.accountId],columns:undefined})));
 expect(await screen.findByText('No posted journal lines in this period.')).toBeTruthy();
});
it('shows permission failure distinctly and never presents a stale successful report as current',async()=>{
 (reportsApi.financial as jest.Mock).mockRejectedValue(Object.assign(new Error('Report permission denied'),{status:403}));const screen=renderScreen();expect(await screen.findByText('Report access required')).toBeTruthy();expect(screen.queryByText('Share PDF')).toBeNull();
});

it('separates closing trial balances from period turnover', async () => {
  (reportsApi.financial as jest.Mock).mockResolvedValue({ ...report, trialBalance: { ...report.trialBalance, totalDebits: '14605.00', totalCredits: '14605.00', closingDebits: '13680.00', closingCredits: '13680.00' } });
  const screen = renderScreen(); await screen.findByText('GST return (IRD)'); fireEvent.press(screen.getByText('Trial balance'));
  expect(screen.getByText('Period debits')).toBeTruthy(); expect(screen.getByText('Period credits')).toBeTruthy();
  expect(screen.getByText('Closing debits')).toBeTruthy(); expect(screen.getByText('Closing credits')).toBeTruthy();
  expect(screen.getAllByText('$13,680.00')).toHaveLength(2); expect(screen.getAllByText('$14,605.00')).toHaveLength(2);
});

it('shows earlier profit as retained earnings with no journal lines to open', async () => {
  const retained = { ...accountRow, accountId: RETAINED_EARNINGS_ROW_ID, accountNumber: null, accountName: 'Retained earnings (earlier years)', accountClass: 'equity' as const, balance: '3800.00', openingDebit: '0.00', openingCredit: '3800.00', closingDebit: '0.00', closingCredit: '3800.00' };
  const note = 'Income and expenses start from zero on 2026-04-01.';
  (reportsApi.financial as jest.Mock).mockResolvedValue({ ...report, trialBalance: { ...report.trialBalance, notes: [note], rows: [...report.trialBalance.rows, retained] } });
  const screen = renderScreen(); await screen.findByText('Share PDF'); expect(screen.queryByText(note)).toBeNull();
  fireEvent.press(screen.getByText('Trial balance'));
  expect(screen.getByText(note)).toBeTruthy(); expect(screen.getByText('$3,800.00')).toBeTruthy();
  expect(screen.queryByLabelText('View Retained earnings (earlier years) journal lines')).toBeNull();
  expect(screen.getByLabelText('View Accounts Receivable journal lines')).toBeTruthy();
});

it('requires report and bank access for the close pack and exports the selected run period',async()=>{
 const previous=useStore.getState().permissions;useStore.setState({permissions:['reports.read']});const screen=renderScreen();await screen.findByText('Share PDF');expect(screen.queryByText('Export accountant close pack')).toBeNull();expect(screen.getByText('The close pack includes bank evidence and requires banking read access.')).toBeTruthy();
 await act(async()=>useStore.setState({permissions:['reports.read','banking.read']}));fireEvent.changeText(screen.getByLabelText('Report start'),'2026-10-01');fireEvent.changeText(screen.getByLabelText('Report end'),'2026-10-31');fireEvent.press(screen.getByText('Run financial report'));await waitFor(()=>expect(reportsApi.financial).toHaveBeenLastCalledWith(expect.objectContaining({from:'2026-10-01',to:'2026-10-31'})));fireEvent.press(await screen.findByText('Export accountant close pack'));await screen.findByText('Accountant close pack ready.');expect(shareClosePack).toHaveBeenCalledWith('2026-10-01','2026-10-31');await act(async()=>useStore.setState({permissions:previous}));
});

it.each([
  ['2000.00', '$2,000.00', '12000.00'],
  ['-500.00', '-$500.00', '9500.00'],
])('shows server accumulated earnings %s as already included in equity', async (accumulatedEarnings, display, equity) => {
  (reportsApi.financial as jest.Mock).mockResolvedValue({ ...report, balanceSheet: {
    ...report.balanceSheet, assets: '12915.00', liabilities: '915.00', equity, accumulatedEarnings,
    rows: [{ ...accountRow, accountNumber: '3000', accountName: 'Owner capital', accountClass: 'equity', balance: '10000.00' }],
  } });
  const screen = renderScreen(); await screen.findByText('Share PDF'); fireEvent.press(screen.getByText('Balance sheet'));
  expect(screen.getByText('Accumulated earnings (included in equity)')).toBeTruthy();
  expect(screen.getByText(display)).toBeTruthy();
  expect(screen.getByText('$10,000.00')).toBeTruthy();
  expect(screen.getByText(equity === '12000.00' ? '$12,000.00' : '$9,500.00')).toBeTruthy();
});

it('does not invent an earnings bridge when an older server omits accumulated earnings', async () => {
  (reportsApi.financial as jest.Mock).mockResolvedValue(report);
  const screen = renderScreen(); await screen.findByText('Share PDF'); fireEvent.press(screen.getByText('Balance sheet'));
  expect(screen.queryByText('Accumulated earnings (included in equity)')).toBeNull();
});

describe('mobile report layout on a 390-402pt iPhone', () => {
  beforeEach(()=>{(reportsApi.financial as jest.Mock).mockResolvedValue(report);});
  const period=(from:string,to:string,label:string)=>({from,to,label,profitLoss:{rows:[],revenue:'12345.67',expenses:'740.00',netIncome:'11605.67'},cashFlow:{rows:[],openingCash:'0.00',inflows:'1234567.89',outflows:'0.00',netCashFlow:'1234567.89',closingCash:'1234567.89'}});
  const columnsReport={...report,meta:{...report.meta,basis:'cash' as const},columns:{mode:'month' as const,periods:[period('2026-01-01','2026-01-31','Jan 2026'),period('2026-02-01','2026-02-28','Feb 2026')]}};

  it('bleeds the period table to the screen edges and sizes columns for full headers and currency values', async () => {
    (reportsApi.financial as jest.Mock).mockResolvedValue(columnsReport);
    const screen=renderScreen();await screen.findByText('Share PDF');fireEvent.press(screen.getByText('Cash flow'));
    const table=screen.getByLabelText('Report period columns');
    expect(StyleSheet.flatten(table.props.style)).toEqual(expect.objectContaining({marginHorizontal:-20}));
    expect(StyleSheet.flatten(table.props.contentContainerStyle)).toEqual(expect.objectContaining({paddingHorizontal:20}));
    for(const header of ['Revenue / inflows','Expenses / outflows','Net income / cash flow']){
      const text=screen.getByText(header);expect(text.props.numberOfLines).toBeUndefined();expect(StyleSheet.flatten(text.props.style).width).toBeGreaterThanOrEqual(144);
    }
    const amount=screen.getAllByText('$1,234,567.89')[0];
    expect(amount.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(amount.props.style)).toEqual(expect.objectContaining({width:expect.any(Number),textAlign:'right',fontVariant:['tabular-nums']}));
    expect(StyleSheet.flatten(amount.props.style).width).toBeGreaterThanOrEqual(144);
  });

  it('gives the report chip strips breathing room at both screen edges', async () => {
    const screen=renderScreen();await screen.findByText('Share PDF');
    for(const label of ['Quarterly columns','Receivables aging','Payables aging']){
      const chip=screen.getByText(label);expect(chip.props.numberOfLines).toBe(1);
    }
    const strips=screen.UNSAFE_getAllByType(ScrollView).filter(view=>view.props.horizontal&&view.props.accessibilityLabel!=='Report period columns');
    expect(strips.length).toBeGreaterThanOrEqual(3);
    for(const strip of strips){expect(StyleSheet.flatten(strip.props.style)).toEqual(expect.objectContaining({marginHorizontal:-20}));expect(StyleSheet.flatten(strip.props.contentContainerStyle)).toEqual(expect.objectContaining({paddingHorizontal:20}));}
  });

  it('shows the running balance of a credit-normal revenue account as its natural balance, matching the report row', async () => {
    const revenueRow={accountId:'22222222-2222-4222-8222-222222222222',accountNumber:'4000',accountName:'Sales',accountClass:'revenue' as const,debit:'0.00',credit:'1739.13',balance:'1739.13'};
    (reportsApi.financial as jest.Mock).mockResolvedValue({...report,profitLoss:{...report.profitLoss,rows:[revenueRow]}});
    (reportsApi.generalLedger as jest.Mock).mockResolvedValueOnce({lines:[{journalEntryId:'33333333-3333-4333-8333-333333333333',entryNumber:'JE-1',date:'2026-03-01',description:'Invoice INV-1',referenceType:'invoice',referenceId:null,accountId:revenueRow.accountId,accountNumber:'4000',accountName:'Sales',debit:'0.00',credit:'1739.13',runningBalance:'-1739.13'}]});
    const screen=renderScreen();await screen.findByText('Share PDF');
    fireEvent.press(screen.getByLabelText('View Sales journal lines'));
    expect(await screen.findByText('Debit $0.00 · Credit $1,739.13 · Running $1,739.13')).toBeTruthy();
  });

  it('keeps debit-normal asset running balances exactly as the server sent them', async () => {
    (reportsApi.financial as jest.Mock).mockResolvedValue({...report,trialBalance:{...report.trialBalance,rows:[{...accountRow,openingDebit:'0.00',openingCredit:'0.00',closingDebit:'50.00',closingCredit:'0.00'}]}});
    (reportsApi.generalLedger as jest.Mock).mockResolvedValueOnce({lines:[{journalEntryId:'33333333-3333-4333-8333-333333333333',entryNumber:'JE-2',date:'2026-03-01',description:'Refund',referenceType:null,referenceId:null,accountId:accountRow.accountId,accountNumber:'1200',accountName:'Accounts Receivable',debit:'0.00',credit:'50.00',runningBalance:'-50.00'}]});
    const screen=renderScreen();await screen.findByText('Share PDF');fireEvent.press(screen.getByText('Trial balance'));
    fireEvent.press(screen.getByLabelText('View Accounts Receivable journal lines'));
    expect(await screen.findByText('Debit $0.00 · Credit $50.00 · Running -$50.00')).toBeTruthy();
  });
});
