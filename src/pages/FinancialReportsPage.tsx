import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { financialReportCsv, reportDatePreset, reportPresetLabels, reportToday, financialReportQuerySchema, type ReportPreset, type ReportSection } from '@ledgercraft/contracts';
import { useQuery } from '@tanstack/react-query';
import { Download, RefreshCw } from 'lucide-react';
import type { FinancialReportQuery, FinancialReportResponse } from '@ledgercraft/contracts';
import { reportsApi } from '@/features/reports/api/reportsApi';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { downloadFinancialReportPdf } from '@/features/reports/reportPdf';
import { ClosePackDownload } from '@/features/reports/ClosePackDownload';
import { PeriodColumnTable } from '@/features/reports/PeriodColumnTable';

const initialTo = reportToday();
const initialFrom = reportDatePreset('year_to_date', initialTo).from;
const formatMoney = (value: string) => new Intl.NumberFormat('en-NZ', { style: 'currency', currency: 'NZD' }).format(Number(value));

function Metric({ label, value, quiet }: { label: string; value: string; quiet?: string }) {
  return <Card><CardContent className="p-5"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums">{formatMoney(value)}</p>{quiet && <p className="mt-1 text-xs text-muted-foreground">{quiet}</p>}</CardContent></Card>;
}

type AccountRows = FinancialReportResponse['profitLoss']['rows'];
function AccountTable({ rows, empty = 'No posted movements in this period.' }: { rows: AccountRows; empty?: string }) {
  if (!rows.length) return <div className="rounded-2xl bg-muted/40 px-6 py-12 text-center text-sm text-muted-foreground">{empty}</div>;
  return <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Account</TableHead><TableHead>Class</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader><TableBody>{rows.map((row) => <TableRow key={row.accountId}><TableCell className="font-medium">{row.accountNumber ? `${row.accountNumber} · ` : ''}{row.accountName}</TableCell><TableCell className="capitalize text-muted-foreground">{row.accountClass}</TableCell><TableCell className="text-right tabular-nums">{formatMoney(row.debit)}</TableCell><TableCell className="text-right tabular-nums">{formatMoney(row.credit)}</TableCell><TableCell className="text-right font-medium tabular-nums">{formatMoney(row.balance)}</TableCell></TableRow>)}</TableBody></Table></div>;
}

function CashFlowAccounts({ rows }: { rows: AccountRows }) {
  return <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Account</TableHead><TableHead className="text-right">Net cash movement</TableHead></TableRow></TableHeader><TableBody>{rows.map(row=><TableRow key={row.accountId}><TableCell className="font-medium">{row.accountNumber} · {row.accountName}</TableCell><TableCell className="text-right tabular-nums">{formatMoney(row.balance)}</TableCell></TableRow>)}</TableBody></Table></div>;
}

function TrialBalanceTable({ report }: { report: FinancialReportResponse['trialBalance'] }) {
  const columns = ['openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit'] as const;
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      {report.closingDebits !== undefined && <Metric label="Closing debits" value={report.closingDebits} />}
      {report.closingCredits !== undefined && <Metric label="Closing credits" value={report.closingCredits} />}
    </div>
    <p className="text-sm text-muted-foreground">Period debits {formatMoney(report.totalDebits)} · Period credits {formatMoney(report.totalCredits)}. Period activity includes reconciliation journals; closing columns show the balances at the report date.</p>
    {report.notes?.map(note => <p key={note} className="text-sm text-muted-foreground">{note}</p>)}
    <div role="region" aria-label="Trial balance opening, period and closing columns" tabIndex={0} className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Account</TableHead>{['Opening debit','Opening credit','Period debit','Period credit','Closing debit','Closing credit'].map(label=><TableHead key={label} className="text-right whitespace-nowrap">{label}</TableHead>)}</TableRow></TableHeader><TableBody>{report.rows.map(row=><TableRow key={row.accountId}><TableCell className="font-medium whitespace-nowrap">{[row.accountNumber, row.accountName].filter(Boolean).join(' · ')}</TableCell>{columns.map(column=><TableCell key={column} className="text-right tabular-nums">{formatMoney(row[column])}</TableCell>)}</TableRow>)}</TableBody></Table></div>
  </div>;
}

export function AgingTable({ report, noun }: { report: FinancialReportResponse['receivablesAging']; noun: string }) {
  if (report.unallocatedControl && report.unallocatedControl !== '0.00') return <div className="space-y-4">
    <div role="alert" className="rounded-xl border border-warning p-4 text-sm">Unallocated posted balance: {formatMoney(report.unallocatedControl)}. Link opening or manual balances to customer or supplier details before aging.</div>
    <AgingTable report={{ ...report, unallocatedControl: '0.00' }} noun={`document-linked ${noun}`} />
  </div>;
  if (!report.items.length) return <div className="rounded-2xl bg-muted/40 px-6 py-12 text-center text-sm text-muted-foreground">No outstanding {noun} at the report date.</div>;
  return <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Document</TableHead><TableHead>Party</TableHead><TableHead>Due</TableHead><TableHead>Age</TableHead><TableHead className="text-right">Outstanding</TableHead></TableRow></TableHeader><TableBody>{report.items.map((item) => <TableRow key={item.id}><TableCell className="font-medium">{item.number}</TableCell><TableCell>{item.partyName}</TableCell><TableCell>{item.dueDate}</TableCell><TableCell>{item.bucket}</TableCell><TableCell className="text-right tabular-nums">{formatMoney(item.balanceDue)}</TableCell></TableRow>)}</TableBody></Table></div>;
}

const gstPositionContent: Record<FinancialReportResponse['taxSummary']['position'], { label: string; badge: string; variant: 'warning' | 'success' | 'secondary' }> = {
  payable: { label: 'Net GST payable to IRD', badge: 'Payable', variant: 'warning' },
  refundable: { label: 'Net GST refundable from IRD', badge: 'Refundable', variant: 'success' },
  nil: { label: 'No GST payable or refundable', badge: 'Nil return', variant: 'secondary' },
};

function formatPeriodDate(value: string) {
  return new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function absoluteMoney(value: string) {
  return value.startsWith('-') ? value.slice(1) : value;
}

function GstReturnPanel({ report }: { report: FinancialReportResponse }) {
  const { taxSummary, meta } = report;
  const position = gstPositionContent[taxSummary.position];

  return <Card role="region" aria-labelledby="gst-return-title">
    <CardHeader>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle id="gst-return-title">GST return (IRD)</CardTitle>
          <p className="mt-2 text-sm text-muted-foreground">{formatPeriodDate(meta.from)} – {formatPeriodDate(meta.to)}</p>
          <p className="mt-1 text-sm text-muted-foreground" data-testid="gst-basis">
            GST calculated on the invoice basis{meta.basis === 'cash' ? ' (the cash-basis selection applies to the other reports, not GST)' : ''}
          </p>
        </div>
        <Badge variant={position.variant}>{position.badge}</Badge>
      </div>
    </CardHeader>
    <CardContent className="space-y-8">
      {taxSummary.warnings.length ? <div role="alert" className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
        {taxSummary.warnings.map((warning) => <p key={warning}>{warning}</p>)}
      </div> : null}
      <dl className="grid overflow-hidden rounded-xl bg-muted/50 sm:grid-cols-3 sm:divide-x sm:divide-border">
        <div className="p-5">
          <dt className="text-sm text-muted-foreground">Output GST (sales)</dt>
          <dd className="mt-2 text-2xl font-bold tabular-nums">{formatMoney(taxSummary.outputGst)}</dd>
        </div>
        <div className="border-t border-border p-5 sm:border-t-0">
          <dt className="text-sm text-muted-foreground">Input GST (purchases &amp; expenses)</dt>
          <dd className="mt-2 text-2xl font-bold tabular-nums">{formatMoney(taxSummary.inputGst)}</dd>
        </div>
        <div className="border-t border-border p-5 sm:border-t-0" data-testid="net-gst-position">
          <dt className="text-sm font-medium">{position.label}</dt>
          <dd className={`mt-2 text-2xl font-bold tabular-nums ${taxSummary.position === 'refundable' ? 'text-success' : ''}`}>{formatMoney(absoluteMoney(taxSummary.netGst))}</dd>
        </div>
      </dl>

      <div>
        <div className="mb-4">
          <h4 className="text-lg font-semibold">Underlying account balances</h4>
          <p className="mt-1 text-sm text-muted-foreground">Period movements from posted and reversed journal entries.</p>
        </div>
        {taxSummary.keyAccounts.length ? <Table>
          <TableCaption className="sr-only">Underlying ledger account balances for this GST period</TableCaption>
          <TableHeader><TableRow><TableHead>Account</TableHead><TableHead>Class</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Period balance</TableHead></TableRow></TableHeader>
          <TableBody>{taxSummary.keyAccounts.map((row) => <TableRow key={row.accountId}>
            <TableCell className="font-medium">{row.accountNumber ? `${row.accountNumber} · ` : ''}{row.accountName}</TableCell>
            <TableCell className="capitalize text-muted-foreground">{row.accountClass}</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(row.debit)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(row.credit)}</TableCell>
            <TableCell className="text-right font-semibold tabular-nums">{formatMoney(row.balance)}</TableCell>
          </TableRow>)}</TableBody>
        </Table> : <div className="rounded-xl bg-muted/40 px-6 py-10 text-center text-sm text-muted-foreground">No GST-related ledger movements in this period.</div>}
      </div>
    </CardContent>
  </Card>;
}

function downloadCsv(report:FinancialReportResponse,section:ReportSection) {
 const blob=new Blob([financialReportCsv(report,section)],{type:'text/csv'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=`Report-${section}-${report.meta.from}-${report.meta.to}.csv`;link.click();URL.revokeObjectURL(url);
}

export default function FinancialReportsPage() {
  const [search] = useSearchParams();
  const options = useQuery({queryKey:['reports','options'],queryFn:reportsApi.options});
  const [section,setSection] = useState('profit-loss');
  const [presetError,setPresetError] = useState('');
  const exportable = ['profit-loss','balance-sheet','trial-balance','cash-flow','receivables','payables'].includes(section);
  const exportSection = (['profit-loss','balance-sheet','trial-balance','cash-flow','receivables','payables'].includes(section)?section:'profit-loss') as ReportSection;
  const linked = financialReportQuerySchema.safeParse({ from: search.get('from'), to: search.get('to'), basis: search.get('basis') ?? 'accrual' });
  const [draft, setDraft] = useState<{from:string;to:string;basis:'accrual'|'cash';columns?:'none'|'month'|'quarter'}>(() => linked.success ? { from: linked.data.from, to: linked.data.to, basis: linked.data.basis } : { from: initialFrom, to: initialTo, basis: 'accrual' as 'accrual' | 'cash' });
  const [query, setQuery] = useState<FinancialReportQuery>({ ...draft, baseCurrency: 'NZD' });
  const report = useQuery({ queryKey: ['reports', 'financial', query], queryFn: () => reportsApi.financial(query) });
  const ledger = useQuery({ queryKey: ['reports', 'general-ledger', query], queryFn: () => reportsApi.generalLedger(query) });
  const data = report.data;
  const summary = useMemo(() => data ? [
    { label: 'Revenue', value: data.profitLoss.revenue }, { label: 'Expenses', value: data.profitLoss.expenses },
    { label: 'Net income', value: data.profitLoss.netIncome }, { label: 'Closing cash', value: data.cashFlow.closingCash },
  ] : [], [data]);

  return <div className="space-y-6">
    <PageHeader title="Financial reports" description="Auditable statements calculated by the server from posted journal entries." actions={<div className="flex gap-2"><Button variant="outline" onClick={() => report.refetch()} disabled={report.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${report.isFetching ? 'animate-spin' : ''}`} />Refresh</Button><Button onClick={() => data && downloadCsv(data,exportSection)} disabled={!data||!exportable}><Download className="mr-2 h-4 w-4" />Export CSV</Button><Button variant="outline" onClick={() => data && downloadFinancialReportPdf(data,exportSection,options.data?.organisationName??'Business')} disabled={!data||!exportable}>Download PDF</Button></div>} />
    {presetError && <p role="alert" className="text-sm text-destructive">{presetError}</p>}
    <Card><CardContent className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_180px_auto]">
      <label className="space-y-2 text-sm font-medium">Date preset<select aria-label="Report date preset" className="h-11 w-full rounded-xl border border-input bg-background px-3" defaultValue="custom" onChange={event=>{setPresetError('');if(event.target.value==='custom')return;try{const config=options.data;setDraft(value=>({...value,...reportDatePreset(event.target.value as ReportPreset,config?.today??reportToday(),config?((config.financialYearStartMonth+10)%12)+1:3,config?.gstPeriod??undefined,config?.timezone??'Pacific/Auckland',config?.financialYearStartDay??1)}));}catch(error){setPresetError(error instanceof Error?error.message:'Date preset unavailable.');}}}><option value="custom">Custom dates</option>{Object.entries(reportPresetLabels).map(([key,label])=><option key={key} value={key} disabled={key==='this_gst_period'&&!options.data?.gstPeriod}>{label}</option>)}</select></label>
      <label className="space-y-2 text-sm font-medium">Columns<select aria-label="Report columns" className="h-11 w-full rounded-xl border border-input bg-background px-3" value={draft.columns??'none'} onChange={event=>setDraft(value=>({...value,columns:event.target.value as 'none'|'month'|'quarter'}))}><option value="none">Total only</option><option value="month">Monthly</option><option value="quarter">Quarterly</option></select></label>
      <label className="space-y-2 text-sm font-medium">From<Input type="date" value={draft.from} onChange={(event) => setDraft((value) => ({ ...value, from: event.target.value }))} /></label>
      <label className="space-y-2 text-sm font-medium">To<Input type="date" value={draft.to} onChange={(event) => setDraft((value) => ({ ...value, to: event.target.value }))} /></label>
      <label className="space-y-2 text-sm font-medium">Basis<Select value={draft.basis} onValueChange={(basis: 'accrual' | 'cash') => setDraft((value) => ({ ...value, basis }))}><SelectTrigger aria-label="Accounting basis"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="accrual">Accrual</SelectItem><SelectItem value="cash">Cash</SelectItem></SelectContent></Select></label>
      <Button className="self-end" onClick={() => setQuery({ ...draft, baseCurrency: 'NZD' })} disabled={!draft.from || !draft.to || draft.from > draft.to}>Run report</Button>
    </CardContent></Card>
    <ClosePackDownload from={query.from} to={query.to}/>
    {report.isLoading && <Card><CardContent className="p-12 text-center text-muted-foreground" role="status">Calculating reports from the ledger…</CardContent></Card>}
    {report.isError && <Card><CardContent className="space-y-3 p-8 text-center"><p className="font-semibold text-destructive">Reports could not be loaded.</p><p className="text-sm text-muted-foreground">{report.error instanceof Error ? report.error.message : 'Try again.'}</p><Button variant="outline" onClick={() => report.refetch()}>Try again</Button></CardContent></Card>}
    {data && <>{data.meta.cashRecognition&&<p className="text-sm text-muted-foreground">Cash basis recognises posted source income and costs as their receivables or payables are settled. GST remains separate; original journals are unchanged.</p>}{data.meta.warnings?.map(warning=><p key={warning} role="alert" className="text-sm text-destructive">{warning}</p>)}<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{summary.map((item) => <Metric key={item.label} {...item} />)}</div>
      <Tabs value={section} onValueChange={setSection} className="space-y-4"><TabsList className="h-auto w-full justify-start overflow-x-auto"><TabsTrigger value="profit-loss">Profit & loss</TabsTrigger><TabsTrigger value="balance-sheet">Balance sheet</TabsTrigger><TabsTrigger value="trial-balance">Trial balance</TabsTrigger><TabsTrigger value="general-ledger">General ledger</TabsTrigger><TabsTrigger value="cash-flow">Cash flow</TabsTrigger><TabsTrigger value="receivables">Receivables</TabsTrigger><TabsTrigger value="payables">Payables</TabsTrigger><TabsTrigger value="tax">Tax</TabsTrigger></TabsList>
        <TabsContent value="profit-loss"><Card><CardHeader><CardTitle>Profit & loss</CardTitle></CardHeader><CardContent className="space-y-5"><div className="grid gap-4 sm:grid-cols-3"><Metric label="Revenue" value={data.profitLoss.revenue} /><Metric label="Expenses" value={data.profitLoss.expenses} /><Metric label="Net income" value={data.profitLoss.netIncome} /></div>{data.columns?<PeriodColumnTable report={data} section="profit-loss"/>:<AccountTable rows={data.profitLoss.rows} />}</CardContent></Card></TabsContent>
        <TabsContent value="balance-sheet"><Card><CardHeader><CardTitle>Balance sheet</CardTitle></CardHeader><CardContent className="space-y-5"><div className="grid gap-4 sm:grid-cols-3"><Metric label="Assets" value={data.balanceSheet.assets} /><Metric label="Liabilities" value={data.balanceSheet.liabilities} /><Metric label="Equity" value={data.balanceSheet.equity} quiet={data.balanceSheet.balanced ? 'Accounting equation balances' : 'Review unbalanced postings'} /></div>{data.balanceSheet.accumulatedEarnings !== undefined && <p className="text-sm text-muted-foreground">Accumulated earnings (included in equity): <span className="font-medium tabular-nums text-foreground">{formatMoney(data.balanceSheet.accumulatedEarnings)}</span></p>}<AccountTable rows={data.balanceSheet.rows} /></CardContent></Card></TabsContent>
        <TabsContent value="trial-balance"><Card><CardHeader><CardTitle>Trial balance</CardTitle></CardHeader><CardContent className="space-y-4"><p className={`text-sm font-medium ${data.trialBalance.balanced ? 'text-success' : 'text-destructive'}`}>{data.trialBalance.balanced ? 'Debits equal credits.' : 'Debits and credits do not balance.'}</p><TrialBalanceTable report={data.trialBalance} /></CardContent></Card></TabsContent>
        <TabsContent value="general-ledger"><Card><CardHeader><CardTitle>General ledger</CardTitle></CardHeader><CardContent>{ledger.isLoading ? <p className="py-12 text-center text-sm text-muted-foreground" role="status">Loading posted journal lines…</p> : ledger.isError ? <div className="space-y-3 py-10 text-center"><p className="text-sm text-destructive">The general ledger could not be loaded.</p><Button variant="outline" onClick={() => ledger.refetch()}>Try again</Button></div> : !ledger.data?.lines.length ? <div className="rounded-2xl bg-muted/40 px-6 py-12 text-center text-sm text-muted-foreground">No posted ledger lines in this period.</div> : <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Entry</TableHead><TableHead>Account</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Running balance</TableHead></TableRow></TableHeader><TableBody>{ledger.data.lines.map((line, index) => <TableRow key={`${line.journalEntryId}-${line.accountId}-${index}`}><TableCell>{line.date}</TableCell><TableCell className="font-medium">{line.entryNumber}</TableCell><TableCell>{line.accountName}</TableCell><TableCell className="min-w-56">{line.description}{line.sourceEntryNumber&&<p className="text-xs text-muted-foreground">Allocated from source {line.sourceEntryNumber}; settlement {line.entryNumber}</p>}</TableCell><TableCell className="text-right tabular-nums">{formatMoney(line.debit)}</TableCell><TableCell className="text-right tabular-nums">{formatMoney(line.credit)}</TableCell><TableCell className="text-right font-medium tabular-nums">{formatMoney(line.runningBalance)}</TableCell></TableRow>)}</TableBody></Table></div>}</CardContent></Card></TabsContent>
        <TabsContent value="cash-flow"><Card><CardHeader><CardTitle>Cash flow</CardTitle></CardHeader><CardContent className="space-y-5"><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Opening cash" value={data.cashFlow.openingCash} /><Metric label="Inflows" value={data.cashFlow.inflows} /><Metric label="Outflows" value={data.cashFlow.outflows} /><Metric label="Closing cash" value={data.cashFlow.closingCash} /></div>{data.columns?<PeriodColumnTable report={data} section="cash-flow"/>:<CashFlowAccounts rows={data.cashFlow.rows} />}</CardContent></Card></TabsContent>
        <TabsContent value="receivables"><Card><CardHeader><CardTitle>Accounts receivable aging · {formatMoney(data.receivablesAging.total)}</CardTitle></CardHeader><CardContent><AgingTable report={data.receivablesAging} noun="receivables" /></CardContent></Card></TabsContent>
        <TabsContent value="payables"><Card><CardHeader><CardTitle>Accounts payable aging · {formatMoney(data.payablesAging.total)}</CardTitle></CardHeader><CardContent><AgingTable report={data.payablesAging} noun="payables" /></CardContent></Card></TabsContent>
        <TabsContent value="tax"><GstReturnPanel report={data} /></TabsContent>
      </Tabs><p className="text-xs text-muted-foreground">Generated {new Date(data.meta.generatedAt).toLocaleString()} · {data.meta.basis} basis · {data.meta.baseCurrency}. Draft documents are excluded.</p></>}
  </div>;
}
