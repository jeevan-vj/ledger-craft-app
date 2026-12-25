import { and, eq } from 'drizzle-orm';
import type { TaxEntityType, UpdateTaxSetAsideRequest } from '@ledgercraft/contracts';
import type { Database } from '../../db/client';
import { businessProfiles } from '../../db/schema/business-profiles';
import { taxEstimateInputs } from '../../db/schema/tax';

export async function entityTypeInTx(tx: Database, organisationId: string): Promise<TaxEntityType | null> {
  const [row] = await tx.select({ entityType: businessProfiles.entityType }).from(businessProfiles).where(eq(businessProfiles.organisationId, organisationId));
  return row?.entityType ?? null;
}

/** False when the company has no business profile to save the choice on. */
export async function saveEntityType(tx: Database, organisationId: string, entityType: TaxEntityType): Promise<boolean> {
  const rows = await tx.update(businessProfiles).set({ entityType, updatedAt: new Date() }).where(eq(businessProfiles.organisationId, organisationId)).returning({ id: businessProfiles.id });
  return rows.length > 0;
}

export async function estimateInputsInTx(tx: Database, organisationId: string, taxYear: number) {
  const [row] = await tx.select({ otherIncome: taxEstimateInputs.otherIncome, lastYearResidualTax: taxEstimateInputs.lastYearResidualTax, provisionalTaxPaid: taxEstimateInputs.provisionalTaxPaid })
    .from(taxEstimateInputs).where(and(eq(taxEstimateInputs.organisationId, organisationId), eq(taxEstimateInputs.taxYear, taxYear)));
  return row ?? { otherIncome: '0.00', lastYearResidualTax: null, provisionalTaxPaid: '0.00' };
}

export async function saveEstimateInputs(tx: Database, ctx: { organisationId: string; userId: string }, input: UpdateTaxSetAsideRequest): Promise<void> {
  const values = { otherIncome: input.otherIncome, lastYearResidualTax: input.lastYearResidualTax, provisionalTaxPaid: input.provisionalTaxPaid, updatedBy: ctx.userId, updatedAt: new Date() };
  await tx.insert(taxEstimateInputs).values({ organisationId: ctx.organisationId, taxYear: input.taxYear, ...values })
    .onConflictDoUpdate({ target: [taxEstimateInputs.organisationId, taxEstimateInputs.taxYear], set: values });
}
