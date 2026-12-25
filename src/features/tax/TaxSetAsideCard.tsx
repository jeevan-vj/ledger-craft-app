import { Link } from 'react-router-dom';
import { TAX_SET_ASIDE_LABEL, formatCurrencyMoney } from './taxSetAsideFormat';
import { Button } from '@/components/ui/button';
import { ContentPanel } from '@/components/ui/ContentPanel';
import { useTaxSetAside } from './taxSetAsideApi';

const DETAILS = '/ird-reports?view=set-aside';

/** Dashboard summary. The tax page shows how each part was worked out. */
export function TaxSetAsideCard() {
  const { data, isError, refetch } = useTaxSetAside();
  if (!data) {
    if (!isError) return null;
    return <ContentPanel><h2 className="text-lg font-semibold">Tax to set aside</h2><p className="mt-1 text-sm text-muted-foreground">This estimate could not be loaded.</p><Button className="mt-4" variant="outline" onClick={() => void refetch()}>Try again</Button></ContentPanel>;
  }
  if (data.incomeTax.status === 'unsupported') return null;
  const setupNeeded = data.incomeTax.status === 'entity_type_needed' || data.gst.status === 'settings_needed';
  return <ContentPanel><section aria-label="Tax to set aside" className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
    <div>
      <h2 className="text-lg font-semibold">Tax to set aside</h2>
      {data.total !== null
        ? <p className="mt-2 text-3xl font-bold tabular-nums">{formatCurrencyMoney(data.total)}</p>
        : <p className="mt-2 max-w-prose text-sm">{[...data.incomeTax.amount === null ? data.incomeTax.notes : [], ...data.gst.amount === null ? data.gst.notes : []].join(' ')}</p>}
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {data.gst.amount !== null && data.gst.status !== 'not_registered' && <div><dt className="text-muted-foreground">GST</dt><dd className="font-semibold tabular-nums">{formatCurrencyMoney(data.gst.amount)}</dd></div>}
        {data.incomeTax.amount !== null && <div><dt className="text-muted-foreground">Income tax</dt><dd className="font-semibold tabular-nums">{formatCurrencyMoney(data.incomeTax.amount)}</dd></div>}
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">{TAX_SET_ASIDE_LABEL}</p>
    </div>
    <Button asChild className="shrink-0 print:hidden" variant={setupNeeded ? 'default' : 'outline'}><Link to={DETAILS}>{setupNeeded ? 'Finish setup' : 'See how it is worked out'}</Link></Button>
  </section></ContentPanel>;
}
