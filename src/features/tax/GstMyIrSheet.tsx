import { Fragment, useMemo, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  GST_MYIR_NEEDS_CONFIRMATION, gstMyIrCopyAllText, gstMyIrDisclosureRows, gstMyIrPlainAmount, gstMyIrSheetSummary, gstMyIrSourceTypeLabels,
  type GstMyIrBoxNumber, type GstMyIrDrilldown, type GstMyIrSheet as GstMyIrSheetDto, type GstMyIrSource, type GstMyIrSourceLink, type GstMyIrSavedReturn, type TaxReturnDto,
} from '@ledgercraft/contracts';
import { Button } from '@/components/ui/button';
import { GstRoundingLine } from './GstRoundingLine';
import { downloadGstMyIrCsv } from './export/gstMyIrCsv';
import { gstMyIrSheetApi } from './gstMyIrSheetApi';
import { gstBox15Text } from './gstReturnBoxRows';

/** Expenses and journals have no page of their own, so those links open the list. */
function sourcePath(link: GstMyIrSourceLink): string {
  if (link.type === 'invoice') return `/invoices/${link.id}`;
  if (link.type === 'bill') return `/bills/${link.id}/edit`;
  if (link.type === 'payment') return `/payments/${link.id}`;
  return link.type === 'expense' ? '/expenses' : '/journal-entries';
}

function SourceReference({ source }: { source: GstMyIrSource }) {
  const inRouter = useInRouterContext();
  const text = source.reference ?? 'Reference unavailable';
  if (!source.link || !inRouter) return <>{text}</>;
  return <Link className="font-medium underline underline-offset-4" to={sourcePath(source.link)}>{text}</Link>;
}

function Drilldown({ box, drilldown }: { box: GstMyIrBoxNumber; drilldown: GstMyIrDrilldown }) {
  if (drilldown.status === 'unavailable') return <p className="text-muted-foreground">{drilldown.reason}</p>;
  const listed = drilldown.status === 'supporting' ? drilldown.supportsBox : box;
  return <div className="space-y-2">
    {drilldown.status === 'supporting' && <p className="text-muted-foreground">Box {box} is worked out from Box {listed}. These are the sources of Box {listed}.</p>}
    {drilldown.note && <p className="text-muted-foreground">{drilldown.note}</p>}
    {drilldown.sources.length === 0 ? <p className="text-muted-foreground">No sources. The saved amount is nil.</p> : <div className="overflow-x-auto"><table aria-label={`Sources for box ${box}`} className="w-full text-sm">
      <thead><tr className="border-b border-border text-left text-muted-foreground"><th scope="col" className="py-2 pr-3 font-medium">Source</th><th scope="col" className="py-2 pr-3 font-medium">Reference</th><th scope="col" className="py-2 pr-3 font-medium">Customer or supplier</th><th scope="col" className="py-2 pr-3 font-medium">Date</th><th scope="col" className="py-2 text-right font-medium">Amount (NZD)</th></tr></thead>
      <tbody>{drilldown.sources.map((source, position) => <tr key={`${source.type}-${source.id}-${position}`} className="border-b border-border align-top">
        <td className="py-2 pr-3">{gstMyIrSourceTypeLabels[source.type]}{source.reversal ? ' (reversal)' : ''}</td>
        <td className="py-2 pr-3"><SourceReference source={source} />{source.description && <span className="block text-muted-foreground">{source.description}</span>}</td>
        <td className="py-2 pr-3">{source.counterparty ?? '–'}</td>
        <td className="py-2 pr-3 whitespace-nowrap">{source.date ?? '–'}</td>
        <td className="py-2 text-right tabular-nums whitespace-nowrap">{source.amount}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row" colSpan={4} className="py-2 pr-3 text-left font-semibold">Total of Box {listed}</th><td className="py-2 text-right font-semibold tabular-nums">{drilldown.total}</td></tr></tfoot>
    </table></div>}
  </div>;
}

/** The saved snapshot laid out in myIR order. It only formats saved figures; nothing is worked out from current books. */
export function GstMyIrSheet({ record }: { record: TaxReturnDto }) {
  const summary = useMemo(() => gstMyIrSheetSummary(record as GstMyIrSavedReturn), [record]);
  const [message, setMessage] = useState(''); const [error, setError] = useState('');
  const [open, setOpen] = useState<GstMyIrBoxNumber>();
  const [detail, setDetail] = useState<GstMyIrSheetDto>(); const [loading, setLoading] = useState(false); const [detailError, setDetailError] = useState('');
  if (!summary) return null;

  async function copy(text: string, confirmation: string) {
    setError(''); setMessage('');
    try { await navigator.clipboard.writeText(text); setMessage(confirmation); }
    catch { setError('Copying is blocked in this browser. Select the amount and copy it yourself.'); }
  }
  async function load() {
    setLoading(true); setDetailError('');
    try { setDetail(await gstMyIrSheetApi.sheet(record.id)); }
    catch (caught) { setDetailError(caught instanceof Error ? caught.message : 'Source detail could not be loaded.'); }
    finally { setLoading(false); }
  }
  function toggle(box: GstMyIrBoxNumber) {
    if (open === box) { setOpen(undefined); return; }
    setOpen(box);
    if (!detail && !loading) void load();
  }
  function download() {
    setError(''); setMessage('');
    try { downloadGstMyIrCsv(summary!); } catch { setError('CSV could not be downloaded.'); }
  }
  const disclosures = gstMyIrDisclosureRows(summary).filter((row) => row.box !== null);

  return <section aria-label="myIR sheet" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-semibold">GST return boxes (copy into myIR)</h3><p className="text-sm text-muted-foreground">{summary.filed ? 'From the filed snapshot.' : 'From the saved snapshot.'} Later changes to the books do not change these figures.</p></div>
      <div className="flex flex-wrap gap-2"><Button size="lg" variant="outline" onClick={() => void copy(gstMyIrCopyAllText(summary), 'All boxes copied')}>Copy all boxes</Button><Button size="lg" variant="outline" onClick={download}>Download CSV</Button></div>
    </div>
    <p aria-live="polite" className="min-h-5 text-sm font-medium">{message}</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="overflow-x-auto"><table aria-label="GST return boxes for myIR" className="w-full text-sm">
      <tbody>{summary.boxes.map((row) => {
        const { amount } = row; const expanded = open === row.box;
        return <Fragment key={row.box}>
          <tr className="border-b border-border align-middle">
            <th scope="row" className="py-2 pr-3 text-left font-medium whitespace-nowrap">Box {row.box}</th>
            <td className="min-w-40 py-2 pr-3 text-muted-foreground">{row.label}</td>
            <td className="py-2 pr-3 text-right font-semibold tabular-nums whitespace-nowrap">{amount === null ? <span className="text-destructive">{GST_MYIR_NEEDS_CONFIRMATION}</span> : `NZD ${row.box === '15' ? gstBox15Text(amount) : amount}`}</td>
            <td className="py-1 text-right whitespace-nowrap">
              {amount !== null && <Button size="lg" variant="ghost" className="px-3" aria-label={`Copy box ${row.box}`} onClick={() => void copy(gstMyIrPlainAmount(amount), `Box ${row.box} copied: ${gstMyIrPlainAmount(amount)}`)}>Copy</Button>}
              <Button size="lg" variant="ghost" className="px-3" aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} sources for box ${row.box}`} onClick={() => toggle(row.box)}>{expanded ? 'Hide sources' : 'Sources'}</Button>
            </td>
          </tr>
          {expanded && <tr className="border-b border-border"><td colSpan={4} className="py-3">
            {loading && <p className="text-muted-foreground">Loading sources…</p>}
            {detailError && !loading && <div className="space-y-2"><p role="alert" className="text-destructive">{detailError}</p><Button size="lg" variant="outline" onClick={() => void load()}>Try again</Button></div>}
            {detail && <Drilldown box={row.box} drilldown={detail.boxes.find((item) => item.box === row.box)!.drilldown} />}
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table></div>
    {summary.boxes.some((row) => row.amount === null) && <p className="text-sm text-destructive">A box marked “{GST_MYIR_NEEDS_CONFIRMATION}” could not be worked out from the books. It is not zero; check the source records before filing.</p>}
    <div className="text-sm"><GstRoundingLine calculation={record.returnData?.gstCalculation} /></div>
    {disclosures.length > 0 && <div><h4 className="text-sm font-semibold">Adjustments and corrections in Box 9 and Box 13</h4><ul className="text-sm">{disclosures.map((row, position) => <li key={position} className="flex justify-between gap-3 border-b border-border py-2"><span className="min-w-0 break-words">Box {row.box}: {row.label}</span><span className="font-semibold tabular-nums whitespace-nowrap">NZD {row.amount}</span></li>)}</ul></div>}
  </section>;
}
