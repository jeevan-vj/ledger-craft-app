import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { authAccounts } from '../../db/schema/identity';

/**
 * True when the user can sign in with an email and password. Users who only
 * sign in with Google or Apple have no `credential` row in auth_accounts.
 */
export async function userHasPassword(db: Database, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: authAccounts.id })
    .from(authAccounts)
    .where(and(eq(authAccounts.userId, userId), eq(authAccounts.providerId, 'credential')))
    .limit(1);
  return rows.length > 0;
}
