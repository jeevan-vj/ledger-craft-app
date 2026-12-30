import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/context/StableAuthContext';
import { bankLedgerApi } from '@/features/accounting-completion/bankLedgerApi';
import type { OpeningLine } from '@/components/accounting/OpeningBalancesPanel';
import { ledgerQueryKeys } from '@/features/app-data/useLedgerQueries';
import type { BankAccount } from '@/types/bankTransaction';

const amount = (account: BankAccount) => new Intl.NumberFormat('en-NZ', { style: 'currency', currency: account.currency }).format(account.openingBalance);

function AccountList({ accounts }: { accounts: BankAccount[] }) {
  return <ul className="mt-2 space-y-1">{accounts.map((account) => <li key={account.id} className="tabular-nums">{account.accountName}: {amount(account)}</li>)}</ul>;
}

/** Flags opening balances that reports cannot see. It links to the reviewed posting step and never posts. */
export function OpeningBalanceNotice({ accounts }: { accounts: BankAccount[] }) {
  const { me } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const missing = accounts.filter((account) => account.openingBalanceStatus === 'not_posted');
  const different = accounts.filter((account) => account.openingBalanceStatus === 'needs_correction');
  // Opening journals take active NZD accounts only.
  const postable = missing.filter((account) => account.isActive && account.currency === 'NZD');
  const canPost = me?.permissions.includes('banking.write') === true;
  const scope = me?.organisation.id;

  async function review() {
    if (!scope) return;
    setBusy(true); setError('');
    try {
      const lines: OpeningLine[] = [];
      for (const account of postable) {
        const ledger = await bankLedgerApi.prepare(account.id, scope);
        const value = Math.abs(account.openingBalance).toFixed(2);
        lines.push({ accountId: ledger.id, debit: account.openingBalance > 0 ? value : '0.00', credit: account.openingBalance < 0 ? value : '0.00' });
      }
      await queryClient.invalidateQueries({ queryKey: ledgerQueryKeys.accounts });
      navigate('/accounts', { state: { openingLines: lines } });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The opening balance step could not be opened. Try again.');
      setBusy(false);
    }
  }

  return <>
    {missing.length > 0 && <Alert>
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>Opening balances are not in your reports yet</AlertTitle>
      <AlertDescription>
        <p>These balances show here, but reports leave them out until you post an opening balance entry.</p>
        <AccountList accounts={missing} />
        {postable.length < missing.length && <p className="mt-2">Opening entries take active NZD accounts only. Ask your accountant about the others.</p>}
        {canPost && postable.length > 0 && <Button className="mt-3" disabled={busy} onClick={() => void review()}>{busy ? 'Opening…' : 'Review and post opening balances'}</Button>}
        {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
      </AlertDescription>
    </Alert>}
    {different.length > 0 && <Alert>
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>Opening balances do not match your reports</AlertTitle>
      <AlertDescription>
        <p>Your opening entry is already posted, but it does not include these amounts. Don’t post it again. Check the entry, then add a journal for the difference if one is needed.</p>
        <AccountList accounts={different} />
        <Button asChild variant="outline" className="mt-3"><Link to="/journal-entries">View journal entries</Link></Button>
      </AlertDescription>
    </Alert>}
  </>;
}
