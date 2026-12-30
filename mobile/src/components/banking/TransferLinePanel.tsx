import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import { GroupedSection, ListRow } from '@/components/ui';
import { bankingApi, type BankTransactionDto } from '@/features/banking/api/bankingApi';
import { useTheme } from '@/theme';
import { space } from '@/theme/tokens';

/** Records an imported line as one side of a transfer, without moving the money again. */
export function TransferLinePanel({ transaction, onTransferred }: { transaction: BankTransactionDto; onTransferred: () => Promise<void> | void }) {
  const theme = useTheme(); const [open, setOpen] = useState(false);
  const accounts = useQuery({ queryKey: ['banking', 'accounts'], queryFn: bankingApi.listAccounts, enabled: open });
  const transfer = useMutation({ networkMode: 'always', mutationFn: (otherAccountId: string) => bankingApi.transferLine(transaction.id, otherAccountId), onSuccess: () => onTransferred() });
  const others = (accounts.data ?? []).filter((account) => account.isActive && account.id !== transaction.bankAccountId);
  const error = transfer.error ?? accounts.error;
  return <GroupedSection title="Transfer" footer={open ? 'If the matching line is already imported on the other account, both are reconciled together. If not, choose Transfer on that line after you import it.' : undefined}>
    <ListRow label="Transfer between my accounts" subtitle={transaction.type === 'debit' ? 'This money went to another account' : 'This money came from another account'} icon={<Feather name="repeat" size={18} color={theme.colors.accentText} />} onPress={() => setOpen((value) => !value)} />
    {open && accounts.isLoading ? <Text style={[theme.type.subhead, styles.copy]}>Loading accounts…</Text> : null}
    {open ? others.map((account) => <ListRow key={account.id} label={account.accountName} subtitle={transfer.isPending && transfer.variables === account.id ? 'Recording transfer…' : account.bankName} onPress={transfer.isPending ? undefined : () => transfer.mutate(account.id)} />) : null}
    {open && accounts.data && !others.length ? <Text style={[theme.type.subhead, styles.copy]}>Add another active bank account to record a transfer.</Text> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={[theme.type.footnote, styles.copy, { color: theme.colors.danger }]}>{error.message}</Text> : null}
  </GroupedSection>;
}

const styles = StyleSheet.create({ copy: { padding: space.lg } });
