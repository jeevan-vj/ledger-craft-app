import type { ReceivingAccountState } from '@/features/payments/useReceivingAccount';

export function ReceivingAccountField({ state }: { state: ReceivingAccountState }) {
  if (state.status === 'unavailable') return <p role="status" className="text-sm text-muted-foreground">Your bank accounts could not be loaded, so this payment will go into the usual account for its payment method.</p>;
  if (state.status === 'ready' && state.options.length === 0) return null;
  return (
    <div className="space-y-2">
      <label className="block space-y-2 text-sm font-medium">
        <span>Paid into *</span>
        <select
          className="flex h-11 w-full rounded-xl border border-input bg-background px-3"
          value={state.selected?.id ?? ''}
          disabled={state.status === 'loading'}
          onChange={(event) => state.choose(event.target.value)}
        >
          {state.status === 'loading' && <option value="">Loading accounts…</option>}
          {state.options.map((account) => <option key={account.id} value={account.id}>{account.accountName}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">Choose where the money went, such as your till for cash, so that account can be reconciled.</p>
    </div>
  );
}
