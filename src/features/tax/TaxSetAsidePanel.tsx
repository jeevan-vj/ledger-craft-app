import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { normaliseSetAsideAmount, type TaxEntityType, type TaxSetAsideResponse } from '@ledgercraft/contracts';
import { PreparationField } from '@/components/accounting/PreparationFields';
import { Button } from '@/components/ui/button';
import { ContentPanel } from '@/components/ui/ContentPanel';
import { taxSetAsideApi, taxSetAsideQueryKey, useTaxSetAside } from './taxSetAsideApi';
import { TAX_SET_ASIDE_LABEL, formatCurrencyMoney as money, formatSetAsideDate as day } from './taxSetAsideFormat';

function Row({ label, detail, value, strong = false }: { label: string; detail?: string; value: string; strong?: boolean }) {
  return <div className="flex items-baseline justify-between gap-4 border-b border-border py-3"><dt className={strong ? 'font-semibold' : ''}>{label}{detail && <span className="block text-sm text-muted-foreground">{detail}</span>}</dt><dd className={`shrink-0 tabular-nums ${strong ? 'text-lg font-bold' : 'font-medium'}`}>{value}</dd></div>;
}
const Notes = ({ notes }: { notes: string[] }) => <>{notes.map((note) => <p key={note} className="max-w-prose text-sm text-muted-foreground">{note}</p>)}</>;

function Summary({ data }: { data: TaxSetAsideResponse }) {
  const missing = [...data.incomeTax.amount === null ? data.incomeTax.notes : [], ...data.gst.amount === null ? data.gst.notes : []];
  return <ContentPanel><section aria-label="Tax to set aside">
    <h2 className="text-xl font-semibold">Tax to set aside</h2>
    <p className="mt-1 text-sm text-muted-foreground">As of {day(data.asOf)} · Financial year {day(data.taxYear.from)} to {day(data.taxYear.to)}</p>
    {data.total !== null ? <p className="mt-5 text-4xl font-bold tabular-nums">{money(data.total)}</p> : <p className="mt-5 max-w-prose font-medium">{[...new Set(missing)].join(' ')}</p>}
    <p className="mt-2 text-sm font-medium">{TAX_SET_ASIDE_LABEL}</p>
    {data.gst.status === 'settings_needed' && <Button asChild className="mt-4" variant="outline"><Link to="/tax-config">Open GST settings</Link></Button>}
  </section></ContentPanel>;
}

function GstBreakdown({ gst }: { gst: TaxSetAsideResponse['gst'] }) {
  if (gst.status === 'not_registered') return <ContentPanel><h2 className="text-lg font-semibold">GST</h2><p className="mt-2 text-sm text-muted-foreground">This business is not GST registered, so no GST is included.</p></ContentPanel>;
  if (gst.amount === null) return null;
  return <ContentPanel><section aria-label="GST breakdown" className="space-y-3"><h2 className="text-lg font-semibold">GST</h2>
    <dl>{gst.periods.map((period) => <Row key={period.periodStart} label={`${day(period.periodStart)} to ${day(period.periodEnd)}`}
      detail={`${period.kind === 'current' ? 'Current period' : 'Finished, not filed'} · due ${day(period.dueDate)}${period.netGst.startsWith('-') ? ` · refund of ${money(period.netGst.slice(1))} counted as zero` : ''}`} value={money(period.amount)} />)}
    <Row strong label="GST to set aside" value={money(gst.amount)} /></dl><Notes notes={gst.notes} /></section></ContentPanel>;
}

function IncomeTaxBreakdown({ data }: { data: TaxSetAsideResponse }) {
  const { incomeTax, inputs, entityType } = data;
  if (incomeTax.profit === null || incomeTax.tax === null || incomeTax.amount === null) return null;
  return <ContentPanel><section aria-label="Income tax breakdown" className="space-y-3"><h2 className="text-lg font-semibold">Income tax</h2>
    <dl><Row label="Profit so far this year" detail={`${day(data.taxYear.from)} to ${day(data.asOf)}`} value={money(incomeTax.profit)} />
      {entityType === 'sole_trader' && inputs.otherIncome !== '0.00' && <Row label="Other income" detail="Uses the lower tax bands first" value={money(inputs.otherIncome)} />}
      {incomeTax.bands.map((band) => <Row key={band.rate} label={`${money(band.taxable)} at ${band.rate}%`} value={money(band.tax)} />)}
      <Row label="Estimated income tax" value={money(incomeTax.tax)} />
      {inputs.provisionalTaxPaid !== '0.00' && <Row label="Provisional tax already paid" value={`-${money(inputs.provisionalTaxPaid)}`} />}
      <Row strong label="Income tax to set aside" value={money(incomeTax.amount)} /></dl><Notes notes={incomeTax.notes} /></section></ContentPanel>;
}

function Provisional({ provisional }: { provisional: TaxSetAsideResponse['provisional'] }) {
  if (provisional.status === 'unavailable') return null;
  return <ContentPanel><section aria-label="Provisional tax estimate" className="space-y-3"><h2 className="text-lg font-semibold">Provisional tax this year</h2>
    {provisional.status === 'last_year_tax_needed' && <p className="max-w-prose text-sm text-muted-foreground">Enter last year’s residual income tax to see whether you may need to pay in instalments.</p>}
    {provisional.total !== null && <dl>{provisional.instalments.map((row) => <Row key={row.number} label={`Instalment ${row.number}`} detail={row.dueDate ? `Due ${day(row.dueDate)}` : undefined} value={money(row.amount)} />)}<Row strong label="Provisional tax for the year" value={money(provisional.total)} /></dl>}
    <Notes notes={provisional.notes} />
    {provisional.total !== null && <p className="max-w-prose text-sm text-muted-foreground">These instalments pay the same income tax shown above, so they are not added to the total.</p>}
    <p className="text-sm font-medium">{TAX_SET_ASIDE_LABEL}</p></section></ContentPanel>;
}

function DetailsForm({ data, onSaved }: { data: TaxSetAsideResponse; onSaved: (value: TaxSetAsideResponse) => void }) {
  const [entityType, setEntityType] = useState<TaxEntityType | null>(data.entityType);
  const [otherIncome, setOtherIncome] = useState(data.inputs.otherIncome);
  const [lastYear, setLastYear] = useState(data.inputs.lastYearResidualTax ?? '');
  const [paid, setPaid] = useState(data.inputs.provisionalTaxPaid);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(false);
  const edit = (set: (value: string) => void) => (value: string) => { set(value); setSaved(false); setError(''); };
  async function save(event: FormEvent) {
    event.preventDefault(); setError(''); setSaved(false);
    if (!entityType) { setError('Choose sole trader or company.'); return; }
    const other = normaliseSetAsideAmount(otherIncome || '0'); const provisional = normaliseSetAsideAmount(paid || '0');
    const last = lastYear.trim() ? normaliseSetAsideAmount(lastYear) : null;
    if (other === null || provisional === null || (lastYear.trim() && last === null)) { setError('Enter amounts of zero or more, with no more than two decimal places.'); return; }
    setBusy(true);
    try { const next = await taxSetAsideApi.save({ taxYear: data.taxYear.year, entityType, otherIncome: other, lastYearResidualTax: last, provisionalTaxPaid: provisional }); setOtherIncome(next.inputs.otherIncome); setLastYear(next.inputs.lastYearResidualTax ?? ''); setPaid(next.inputs.provisionalTaxPaid); setSaved(true); onSaved(next); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Your tax details could not be saved.'); }
    finally { setBusy(false); }
  }
  return <ContentPanel><form aria-label="Your tax details" className="space-y-5" onSubmit={(event) => void save(event)} noValidate>
    <h2 className="text-lg font-semibold">Your tax details</h2>
    <fieldset disabled={busy}><legend className="mb-2 text-sm font-medium">How is the business set up?</legend><div className="flex flex-wrap gap-x-8">
      {([['sole_trader', 'Sole trader'], ['company', 'Company']] as const).map(([value, label]) => <label key={value} className="flex min-h-11 items-center gap-3 text-sm"><input type="radio" name="entity-type" className="h-4 w-4 accent-primary" checked={entityType === value} onChange={() => { setEntityType(value); setSaved(false); setError(''); }} />{label}</label>)}
    </div></fieldset>
    <div className="grid gap-5 sm:grid-cols-2">
      {entityType === 'sole_trader' && <div><PreparationField label="Other income this year" value={otherIncome} disabled={busy} onChange={edit(setOtherIncome)} /><p className="mt-1 text-xs text-muted-foreground">Wages or other income before tax, for the whole year.</p></div>}
      <div><PreparationField label="Last year’s residual income tax" value={lastYear} disabled={busy} onChange={edit(setLastYear)} /><p className="mt-1 text-xs text-muted-foreground">From your last tax return or myIR. Leave empty if you do not know it.</p></div>
      <div><PreparationField label="Provisional tax paid this year" value={paid} disabled={busy} onChange={edit(setPaid)} /><p className="mt-1 text-xs text-muted-foreground">Total paid to IRD so far for this tax year.</p></div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex items-center gap-4"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save tax details'}</Button>{saved && <p role="status" className="text-sm">Saved</p>}</div>
  </form></ContentPanel>;
}

export function TaxSetAsidePanel({ canWrite }: { canWrite: boolean }) {
  const queryClient = useQueryClient();
  const { data, isError, error, refetch } = useTaxSetAside();
  if (!data) return isError
    ? <ContentPanel><p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : 'This estimate could not be loaded.'}</p><Button className="mt-3" variant="outline" onClick={() => void refetch()}>Try again</Button></ContentPanel>
    : <ContentPanel><p role="status">Working out your tax estimate…</p></ContentPanel>;
  if (data.incomeTax.status === 'unsupported') return <Summary data={data} />;
  const form = canWrite
    ? <DetailsForm key={data.taxYear.year} data={data} onSaved={(value) => queryClient.setQueryData<TaxSetAsideResponse>(taxSetAsideQueryKey, value)} />
    : <p className="text-sm text-muted-foreground">An owner, admin or accountant can change the tax details behind this estimate.</p>;
  return <div className="space-y-6"><Summary data={data} />{data.entityType === null && form}
    <GstBreakdown gst={data.gst} /><IncomeTaxBreakdown data={data} /><Provisional provisional={data.provisional} />{data.entityType !== null && form}</div>;
}
