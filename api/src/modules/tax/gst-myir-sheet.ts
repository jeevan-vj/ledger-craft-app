import { gstAdjustmentTypeLabels, gstMyIrSheetSchema, gstMyIrSheetSummary, type GstAdjustment, type GstMyIrBoxNumber, type GstMyIrDrilldown, type GstMyIrSheet, type GstMyIrSource, type GstMyIrSourceLink, type GstPriorPeriodCorrectionDisclosure, type TaxReturnDto } from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { apiError } from '../../http-error';
import { withOrganisationTx } from '../auth/bind-organisation';
import { attributeGstBoxes, V2_REASON, type AttributedSource, type BoxAttribution } from './gst-myir-attribution';
import { gstSourceReferences, type GstReferenceKind, type GstSourceReference } from './gst-myir-sheet.repository';
import * as repo from './tax.repository';

type Context = { organisationId: string; userId: string };
type References = Map<GstReferenceKind, Map<string, GstSourceReference>>;
type Lookup = { kind: GstReferenceKind; id: string };

/** The saved sheet with the sources behind each box. The books are never recalculated. */
export async function gstMyIrSheetForUser(db: Database, userId: string, id: string): Promise<GstMyIrSheet> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const saved = await repo.getReturn(tx, ctx.organisationId, id);
    if (!saved) throw new HTTPException(404, { message: 'Tax return not found' });
    if (saved.returnType !== 'GST') throw apiError(422, 'GST_RETURN_REQUIRED', 'Only a GST return has a myIR sheet.');
    return gstMyIrSheetInTx(tx, ctx, saved);
  });
}

async function gstMyIrSheetInTx(tx: Database, ctx: Context, saved: TaxReturnDto): Promise<GstMyIrSheet> {
  const summary = gstMyIrSheetSummary(saved); const snapshot = saved.returnData?.gstCalculation;
  if (!summary || !snapshot) throw apiError(409, 'GST_SNAPSHOT_REQUIRED', 'This legacy GST record has no authoritative source snapshot, so it has no myIR sheet.');
  if (snapshot.version !== 'gst-ledger-v3') {
    return gstMyIrSheetSchema.parse({ ...summary, drilldownUnavailable: true, boxes: summary.boxes.map((row) => ({ ...row, drilldown: { status: 'unavailable', reason: V2_REASON } })) });
  }
  const adjustments = saved.returnData?.gstReview?.adjustments ?? []; const corrections = snapshot.priorPeriodCorrections ?? [];
  const attribution = attributeGstBoxes(snapshot, adjustments);
  const references = await loadReferences(tx, ctx.organisationId, Object.values(attribution), corrections);
  const drilldown = (box: GstMyIrBoxNumber): GstMyIrDrilldown => {
    const found = attribution[box];
    return found.status === 'unavailable' ? found : { ...found, sources: found.sources.map((row) => describe(row, references, adjustments, corrections)) };
  };
  return gstMyIrSheetSchema.parse({ ...summary, drilldownUnavailable: false, boxes: summary.boxes.map((row) => ({ ...row, drilldown: drilldown(row.box) })) });
}

function lookupFor(row: AttributedSource, corrections: GstPriorPeriodCorrectionDisclosure[]): Lookup | null {
  if (row.type === 'adjustment' || row.type === 'box') return null;
  if (row.type === 'prior_period_correction') { const correction = corrections[row.index!]; return { kind: correction.sourceType, id: correction.sourceId }; }
  return { kind: row.type, id: row.id };
}

async function loadReferences(tx: Database, organisationId: string, boxes: BoxAttribution[], corrections: GstPriorPeriodCorrectionDisclosure[]): Promise<References> {
  const wanted = new Map<GstReferenceKind, string[]>();
  for (const box of boxes) {
    if (box.status === 'unavailable') continue;
    for (const row of box.sources) {
      const lookup = lookupFor(row, corrections);
      if (lookup) wanted.set(lookup.kind, [...(wanted.get(lookup.kind) ?? []), lookup.id]);
    }
  }
  const result: References = new Map();
  for (const [kind, ids] of wanted) result.set(kind, await gstSourceReferences(tx, organisationId, kind, ids));
  return result;
}

/** Links only to records this organisation still holds. */
function linkFor(lookup: Lookup, found: GstSourceReference | undefined): GstMyIrSourceLink | null {
  if (!found) return null;
  switch (lookup.kind) {
    case 'invoice': case 'bill': case 'expense': case 'journal': return { type: lookup.kind, id: lookup.id };
    case 'payment': return { type: 'payment', id: lookup.id, ...(found.parentId ? { invoiceId: found.parentId } : {}) };
    case 'bill_payment': return found.parentId ? { type: 'bill', id: found.parentId } : null;
    case 'credit_note': case 'credit_note_refund': return found.parentId ? { type: 'invoice', id: found.parentId } : null;
    case 'customs_gst': return null;
  }
}

function describe(row: AttributedSource, references: References, adjustments: GstAdjustment[], corrections: GstPriorPeriodCorrectionDisclosure[]): GstMyIrSource {
  const base = { type: row.type, id: row.id, reversal: row.reversal, date: row.date, amount: row.amount };
  if (row.type === 'box') return { ...base, reference: `Box ${row.id.replace('box-', '')}`, counterparty: null, description: null, link: null };
  if (row.type === 'adjustment') {
    const saved = adjustments[row.index!];
    return { ...base, reference: saved.sourceReference, counterparty: null, description: `${gstAdjustmentTypeLabels[saved.type ?? 'other']}: ${saved.reason}`, link: null };
  }
  const lookup = lookupFor(row, corrections)!; const found = references.get(lookup.kind)?.get(lookup.id);
  const correction = row.type === 'prior_period_correction' ? corrections[row.index!] : undefined;
  return {
    ...base, reference: found?.reference ?? null, counterparty: found?.counterparty ?? null, link: linkFor(lookup, found),
    description: correction ? `Correction for ${correction.originalPeriodStart} to ${correction.originalPeriodEnd}: ${correction.reason}` : null,
  };
}
