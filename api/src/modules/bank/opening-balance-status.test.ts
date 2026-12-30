import { describe, expect, it } from 'vitest';
import { accounts, journalEntries } from '../../db/schema/accounts';
import { organisationMemberships, organisations, users } from '../../db/schema/identity';
import { ORG_A, USER_A, withTestDb } from '../../test/harness';
import { postOpeningBalancesForUser } from '../accounting/recovery.service';
import { prepareBankLedgerForUser } from '../accounts/accounts.service';
import { createJournalEntryForUser, updateJournalEntryForUser } from '../journals/journals.service';
import { createBankAccountForUser, getBankAccountForUser, listBankAccountsForUser } from './bank.service';

type Db = Parameters<Parameters<typeof withTestDb>[0]>[0]['db'];

async function seed(db: Db) {
  await db.insert(users).values({ id: USER_A, name: 'Owner', email: 'opening-status@example.test' });
  await db.insert(organisations).values({ id: ORG_A, name: 'Opening status company' });
  await db.insert(organisationMemberships).values({ organisationId: ORG_A, userId: USER_A, role: 'owner' });
  const [capital] = await db.insert(accounts).values({ organisationId: ORG_A, userId: USER_A, name: 'Capital', type: 'equity', accountNumber: '3000', accountClass: 'equity' }).returning();
  const bank = async (accountName: string, openingBalance: string, accountType: 'checking' | 'credit_card' = 'checking') => {
    const row = await createBankAccountForUser(db, USER_A, { accountName, accountType, openingBalance, accountNumber: crypto.randomUUID(), bankName: 'Test', currency: 'NZD' });
    return { ...row, ledger: async () => (await prepareBankLedgerForUser(db, USER_A, { bankAccountId: row.id })).id };
  };
  const statuses = async () => Object.fromEntries((await listBankAccountsForUser(db, USER_A)).bankAccounts.map((row) => [row.accountName, row.openingBalanceStatus]));
  const open = (lines: Array<{ accountId: string; debit: string; credit: string }>) => postOpeningBalancesForUser(db, USER_A, { date: '2026-04-01', reference: 'Opening', reviewed: true, lines });
  const journal = async (debitAccountId: string, creditAccountId: string, amount: string, post = true) => {
    const entry = await createJournalEntryForUser(db, USER_A, { description: 'Correction', entryDate: '2026-04-02', debitAccountId, creditAccountId, amount });
    if (post) await updateJournalEntryForUser(db, USER_A, entry.id, { status: 'posted' });
  };
  return { capital: capital!.id, bank, statuses, open, journal };
}

describe('opening balance status on bank accounts', () => {
  it('flags an unposted opening balance until the opening journal has it, without posting anything', () => withTestDb(async ({ db }) => {
    const { capital, bank, statuses, open } = await seed(db);
    const cheque = await bank('Cheque', '10000.00');
    const card = await bank('Card', '-250.50', 'credit_card');
    await bank('New', '0');
    expect(await statuses()).toEqual({ Cheque: 'not_posted', Card: 'not_posted', New: 'none' });
    expect(await db.select().from(journalEntries)).toHaveLength(0);

    await open([
      { accountId: await cheque.ledger(), debit: '10000', credit: '0' },
      { accountId: await card.ledger(), debit: '0', credit: '250.50' },
      { accountId: capital, debit: '0', credit: '9749.50' },
    ]);
    expect(await statuses()).toEqual({ Cheque: 'posted', Card: 'posted', New: 'none' });
    expect((await getBankAccountForUser(db, USER_A, cheque.id)).openingBalanceStatus).toBe('posted');
  }));

  it('asks for a correction, not a second opening journal, when the posted one left an account out', () => withTestDb(async ({ db }) => {
    const { capital, bank, statuses, open, journal } = await seed(db);
    const cheque = await bank('Cheque', '10000.00');
    const savings = await bank('Savings', '500.00');
    await open([{ accountId: await cheque.ledger(), debit: '9000', credit: '0' }, { accountId: capital, debit: '0', credit: '9000' }]);
    expect(await statuses()).toEqual({ Cheque: 'needs_correction', Savings: 'needs_correction' });
    await expect(open([{ accountId: await savings.ledger(), debit: '500', credit: '0' }, { accountId: capital, debit: '0', credit: '500' }])).rejects.toThrow(/already exist/);

    await journal(await savings.ledger(), capital, '500', false);
    expect((await statuses()).Savings).toBe('needs_correction');
    await journal(await savings.ledger(), capital, '500');
    await journal(await cheque.ledger(), capital, '1000');
    expect(await statuses()).toEqual({ Cheque: 'posted', Savings: 'posted' });
  }));
});
