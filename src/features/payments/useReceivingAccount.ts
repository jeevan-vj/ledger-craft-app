import { useEffect, useMemo, useState } from 'react';
import { defaultReceivingAccount } from '@ledgercraft/contracts';
import { bankApi } from '@/features/bank/api/bankApi';
import type { BankAccount } from '@/types/bankTransaction';

/** The account a payment goes into: the user's choice for this method, else the default the server would use. */
export function useReceivingAccount(method: string) {
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [defaultId, setDefaultId] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [chosen, setChosen] = useState<{ method: string; id: string } | null>(null);

  useEffect(() => {
    let current = true;
    Promise.all([bankApi.listAccounts(), bankApi.defaultAccountId()])
      .then(([list, id]) => { if (current) { setAccounts(list); setDefaultId(id); setStatus('ready'); } })
      .catch(() => { if (current) setStatus('unavailable'); });
    return () => { current = false; };
  }, []);

  // Payments post in NZD, so only NZD accounts can receive one.
  const options = useMemo(() => accounts.filter((account) => account.isActive && account.currency === 'NZD'), [accounts]);
  const selected = options.find((account) => chosen?.method === method && account.id === chosen.id)
    ?? defaultReceivingAccount(options, defaultId, method);
  return {
    status, options, selected,
    choose: (id: string) => setChosen({ method, id }),
    reset: () => setChosen(null),
  };
}
export type ReceivingAccountState = ReturnType<typeof useReceivingAccount>;
