import type { Context, Next } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { OrganisationPermission } from '@ledgercraft/contracts';
import type { AppEnv } from '../../types';
import { withOrganisationTx } from './bind-organisation';
import { hasPermission } from './permissions';
import { requireSession } from './require-session';

const resourceDomains: Array<[RegExp, 'customers' | 'invoices' | 'bills' | 'banking' | 'reports' | 'settings' | 'api']> = [
  [/^\/(?:api\/)?customers(?:\/|$)/, 'customers'],
  [/^\/(?:api\/)?(?:invoices|quotes|quote-requests|credit-notes|payments|receipts|sales)(?:\/|$)/, 'invoices'],
  [/^\/(?:api\/)?(?:vendors|bills|expenses|expense-categories)(?:\/|$)/, 'bills'],
  [/^\/(?:api\/)?(?:bank-default-account|bank-accounts|bank-transactions|bank-transfers|bank-matching-rules|transaction-imports|reconciliation-sessions|book-entries|accounts|journal-entries|fx-revaluations)(?:\/|$)/, 'banking'],
  [/^\/(?:api\/)?(?:reports|tax|tax-configurations|tax-returns|tax-adjustments|dashboard|dashboard-layouts|saved-reports)(?:\/|$)/, 'reports'],
  [/^\/(?:api\/)?(?:business-profile|quote-request-sources|items|item-categories|objects|currency-settings|currencies|exchange-rates|recurring-templates|recurring-runs)(?:\/|$)/, 'settings'],
  [/^\/(?:api\/)?(?:ai|conversations)(?:\/|$)/, 'api'],
];

const fixedRoutePermissions: Array<[RegExp, OrganisationPermission]> = [
  [/^\/(?:api\/)?fx-revaluations\/preview$/, 'banking.read'],
  [/^\/(?:api\/)?invoices-import$/, 'invoices.import'],
  [/^\/(?:api\/)?invoices-export\.csv$/, 'invoices.write'],
  [/^\/(?:api\/)?(?:bills|vendors)-export\.csv$/, 'bills.write'],
  [/^\/(?:api\/)?items\/export$/, 'settings.write'],
  [/^\/(?:api\/)?recurring-templates\/preview$/, 'settings.read'],
  [/^\/(?:api\/)?bank-transactions\/export\.csv$/, 'banking.write'],
  [/^\/(?:api\/)?ai(?:\/|$)/, 'ai.use'],
];

function isReadMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD';
}

export function permissionForRequest(method: string, path: string): OrganisationPermission | null {
  if (/^\/(?:api\/)?accounting-periods(?:\/|$)/.test(path)) return isReadMethod(method) ? 'reports.read' : 'banking.write';
  if (['POST', 'DELETE'].includes(method) && /^\/(?:api\/)?objects\/receipts$/.test(path)) return 'bills.write';
  if (!isReadMethod(method) && /^\/(?:api\/)?customers\/[^/]+\/statement(?:\/|$)/.test(path)) return 'banking.write';
  if (/^\/(?:api\/)?customer-statements(?:\/|$)/.test(path)) return isReadMethod(method) ? 'customers.read' : 'banking.write';
  if (/^\/(?:api\/)?payment-reminders\/settings$/.test(path)) return isReadMethod(method) ? 'settings.read' : 'settings.write';
  if (/^\/(?:api\/)?payment-reminders(?:\/|$)/.test(path)) return isReadMethod(method) ? 'invoices.read' : 'banking.write';
  if (/^\/(?:api\/)?bank-feeds(?:\/|$)/.test(path)) return isReadMethod(method) ? 'banking.read' : 'banking.write';
  if (/^\/(?:api\/)?payments\/(?:stripe\/(?:balance|operations|settlements)|[^/]+\/stripe\/(?:verify|refund))$/.test(path)) return 'payments.manage';
  if (/^\/(?:api\/)?tax\/gst-settings(?:\/|$)/.test(path)) return isReadMethod(method) ? 'settings.read' : 'settings.write';
  if (!isReadMethod(method) && /^\/(?:api\/)?(?:tax-returns|tax-adjustments)(?:\/|$)/.test(path)) return 'banking.write';
  if (!isReadMethod(method) && /^\/(?:api\/)?tax-configurations(?:\/|$)/.test(path)) return 'settings.write';
  if (!isReadMethod(method) && /^\/(?:api\/)?tax\/gst-preparation$/.test(path)) return 'banking.write';
  if (!isReadMethod(method) && /^\/(?:api\/)?tax\/set-aside$/.test(path)) return 'banking.write';
  if (!isReadMethod(method) && /^\/(?:api\/)?tax\/gst-corrections(?:\/|$)/.test(path)) return 'banking.write';
  if (!isReadMethod(method) && /^\/(?:api\/)?tax\/sales-tax-reclassifications(?:\/|$)/.test(path)) return 'banking.write';
  if (/^\/(?:api\/)?payments\/stripe\/account(?:\/|$)/.test(path)) {
    return isReadMethod(method) ? 'invoices.read' : 'payments.manage';
  }
  if (/^\/(?:api\/)?invoice-imports(?:\/|$)/.test(path)) {
    return isReadMethod(method) ? 'invoices.read' : 'invoices.import';
  }
  const fixed = fixedRoutePermissions.find(([pattern]) => pattern.test(path));
  if (fixed) return fixed[1];
  if (/^\/(?:api\/)?conversations(?:\/|$)/.test(path) && !isReadMethod(method)) return 'ai.use';
  const match = resourceDomains.find(([pattern]) => pattern.test(path));
  if (!match) return null;
  const domain = match[1];
  if (domain === 'api') return 'api.access';
  if (domain === 'reports') return 'reports.read';
  const action = isReadMethod(method) ? 'read' : 'write';
  return `${domain}.${action}` as OrganisationPermission;
}

export async function authorizeProtectedRequest(c: Context<AppEnv>, next: Next) {
  const permission = permissionForRequest(c.req.method, c.req.path);
  if (!permission) return next();
  const { db, user } = await requireSession(c);
  await withOrganisationTx(db, user.id, async (_tx, context) => {
    if (!hasPermission(context.role, permission)) {
      throw new HTTPException(403, { message: `Missing permission: ${permission}` });
    }
  });
  return next();
}
