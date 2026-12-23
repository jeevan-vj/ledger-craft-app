import { and, eq } from 'drizzle-orm';
import { expect } from 'vitest';
import type { GstPreparationResponse, OrganisationRole, TaxReturnDto } from '@ledgercraft/contracts';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { activeOrganisationSelections, organisationMemberships } from '../../db/schema/identity';
import { getDatabaseUrl } from '../../env';
import type { AppDependencies } from '../../types';
import { createAuth } from '../auth/auth';

const origin = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };
export const PERIOD = { from: '2026-09-01', to: '2026-10-31' };

export async function gstCompany(options: { registeredFrom?: string; deps?: Partial<AppDependencies> } = {}) {
  const { db, sql } = createDb(getDatabaseUrl());
  const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true, ...options.deps });
  async function person(name: string) {
    const email = `${crypto.randomUUID()}@example.test`;
    const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: origin, body: JSON.stringify({ name, email, password: 'Local-GST-flow-2026!' }) });
    expect(signup.status).toBeLessThan(400);
    const headers = { ...origin, Cookie: signup.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
    const request = async <T = Record<string, unknown>>(path: string, method = 'GET', body?: unknown, expected = 200) => {
      const response = await app.request(path, { method, headers: { ...headers, ...(method === 'POST' ? { 'Idempotency-Key': crypto.randomUUID() } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const value = response.status === 204 ? null : await response.json();
      expect(response.status, `${name}: ${method} ${path} ${JSON.stringify(value)}`).toBe(expected);
      return value as T;
    };
    const me = await request<{ user: { id: string }; organisation: { id: string } }>('/api/me');
    return { id: me.user.id, ownOrganisationId: me.organisation.id, email, name, request };
  }
  const owner = await person('Olive Owner');
  const organisationId = owner.ownOrganisationId;
  /** A real second account that joined this company and has it selected. */
  async function join(role: OrganisationRole) {
    const user = await person(`${role} person`);
    await db.insert(organisationMemberships).values({ organisationId, userId: user.id, role });
    await db.insert(activeOrganisationSelections).values({ userId: user.id, organisationId })
      .onConflictDoUpdate({ target: activeOrganisationSelections.userId, set: { organisationId } });
    return user;
  }
  async function leave(userId: string) {
    await db.update(organisationMemberships).set({ removedAt: new Date() }).where(and(eq(organisationMemberships.organisationId, organisationId), eq(organisationMemberships.userId, userId)));
  }
  await owner.request('/api/business-profile', 'PUT', { name: 'Kauri GST Limited', email: 'owner@example.test', country: 'NZ', defaultTaxRate: '15' });
  await owner.request('/api/tax/gst-settings', 'PUT', { gstRegistrationStatus: 'registered', taxId: '49091850', gstRegisteredFrom: options.registeredFrom ?? '2026-07-01', gstAccountingBasis: 'invoice', gstFilingFrequency: 'two_monthly', gstPeriodAnchor: 10 });
  const customer = await owner.request<{ id: string }>('/api/customers', 'POST', { name: 'Harbour Cafe', email: 'buyer@example.test' }, 201);
  async function invoice(date: string) {
    const created = await owner.request<{ id: string }>('/api/invoices', 'POST', { customerId: customer.id, date, dueDate: '2026-11-30', currency: 'NZD', taxInclusive: false, taxRate: '15', items: [{ description: 'Consulting', quantity: '1', rate: '1000' }] }, 201);
    await owner.request(`/api/invoices/${created.id}`, 'PATCH', { status: 'sent' });
    return created;
  }
  async function draft() {
    const figures = await owner.request<GstPreparationResponse>(`/api/tax/gst-preparation?from=${PERIOD.from}&to=${PERIOD.to}`);
    return owner.request<TaxReturnDto>('/api/tax-returns', 'POST', {
      periodStart: PERIOD.from, periodEnd: PERIOD.to, returnType: 'GST',
      totalSales: figures.totalSales, totalPurchases: figures.totalPurchases, gstOnSales: figures.gstOnSales, gstOnPurchases: figures.gstOnPurchases, netGst: figures.netGstPosition,
      returnData: { preparation: { basis: figures.basis, baseCurrency: 'NZD', calculationFingerprint: figures.calculation!.fingerprint } },
    }, 201);
  }
  return { app, db, sql, owner, organisationId, person, join, leave, invoice, draft };
}
