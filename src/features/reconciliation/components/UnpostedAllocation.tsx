import { useState } from 'react';
import type { BankTransactionDto } from '@ledgercraft/contracts';
import { AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { bankReconciliationApi } from '../api/bankReconciliationApi';

export function UnpostedAllocation({ transaction, currency, onCleared }: { transaction: BankTransactionDto; currency: string; onCleared: () => Promise<void> | void }) {
  const [clearing, setClearing] = useState(false);
  const rows = [
    ...transaction.splits.map((split) => ({ id: split.id, label: split.category, amount: split.amount })),
    ...transaction.documentConnections.map((link) => ({ id: link.id, label: `${link.documentType === 'invoice' ? 'Invoice' : 'Bill'} ${link.documentNumber}`, amount: link.amount })),
  ];

  const clear = async () => {
    setClearing(true);
    try {
      await bankReconciliationApi.clearAllocations(transaction.id);
      toast.success('Allocation cleared. Match this line in Reconciliation.');
      await onCleared();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not clear this allocation');
    } finally { setClearing(false); }
  };

  return (
    <section aria-label="Unposted allocation" className="space-y-4 rounded-2xl bg-warning/10 p-5">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        <div>
          <p className="font-semibold">This allocation is not in your accounts</p>
          <p className="mt-1 text-sm text-muted-foreground">
            It was saved in an earlier version and never posted. Clear it, then match the line again.
            {transaction.documentConnections.length ? ' Linked invoices and bills go back to the balance their recorded payments support.' : ''}
          </p>
        </div>
      </div>
      <ul className="space-y-1 text-sm">
        {rows.map((row) => <li key={row.id} className="flex justify-between gap-4"><span>{row.label}</span><span className="font-semibold tabular-nums">{currency} {row.amount}</span></li>)}
      </ul>
      <Button onClick={() => void clear()} disabled={clearing}>{clearing ? 'Clearing…' : 'Clear allocation'}</Button>
    </section>
  );
}
