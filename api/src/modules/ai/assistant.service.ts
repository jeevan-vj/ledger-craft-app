import {
  assistantStreamEventSchema,
  assistantTurnResponseSchema,
  assistantTurnStatusSchema,
  expenseSchema,
  invoiceSchema,
  quoteSchema,
  previewAssistantProposalResponseSchema,
  type AssistantStreamEvent,
  type AssistantTurnRequest,
  type AssistantTurnResponse,
  type AssistantPart,
  type AssistantStartersResponse,
  type AssistantTurnStatus,
  type CreateInvoiceRequest,
  type CreateQuoteRequest,
  type ExpenseDto,
  type PreviewAssistantProposalRequest,
  type PreviewAssistantProposalResponse,
  type InvoiceDto,
  type QuoteDto,
  type SaveAssistantDraftRequest,
  type SaveAssistantExpenseRequest,
} from '@ledgercraft/contracts';
import type { Database } from '../../db/client';
import { apiError, errorCodeFromCause } from '../../http-error';
import { withOrganisationTx } from '../auth/bind-organisation';
import type { AppCapabilities } from '../../types';
import { getIdempotencyRecord, insertIdempotencyRecord, assertReplayMatches, type IdempotencyScope } from '../invoices/idempotency';
import { createInvoiceInTx } from '../invoices/invoices.service';
import { computeInvoiceTotals } from '../invoices/totals';
import { getInvoice } from '../invoices/invoices.repository';
import { createExpenseInTx } from '../expenses/expenses.service';
import { getQuote } from '../quotes/quotes.repository';
import { createQuoteInTx } from '../quotes/quotes.service';
import { aucklandToday } from '../quotes/quotes.transitions';
import { assistantStarters } from './assistant.actions';
import { getCustomer } from '../customers/customers.repository';
import { getItem } from '../items/items.repository';
import { getBusinessProfile } from '../business-profile/business-profile.repository';
import { decimal } from '../invoices/money';
import { getLocalization } from '../currency/currency.repository';
import { resolveDocumentCurrency } from '../currency/currency.service';
import { ASSISTANT_DEFAULTS, assistantEnabled, resolveAssistantTurnBudget, resolveLimits, tokenCostUsd, type AssistantRuntime } from './assistant.config';
import { runAssistantLoop } from './assistant.loop';
import { consumeAssistantPreview } from './assistant.preview-limit';
import { createTextCoalescer } from './assistant.stream';
import { nameInitialAssistantConversation } from './assistant.title';
import type { WorkersAiBinding } from './workers-ai';
import {
  claimInitialAssistantTitle,
  ensureAssistantConversation,
  findAssistantTurnByIdempotency,
  findProposal,
  finishAssistantTurn,
  getAssistantTurnForActor,
  insertAssistantEvent,
  insertAssistantPrompt,
  insertAssistantTurn,
  markProposalSaved,
  purgeAssistantRetention,
  saveAssistantTurnProgress,
  storeAssistantTurn,
  updateAssistantEvent,
  usageSince,
  type AssistantOutcome,
} from './assistant.store';
import { abortAssistantTurn, isAssistantTurnIdempotencyConflict, stopTrackingAssistantTurn, trackAssistantTurn } from './assistant.turns';
import type { AssistantProposal } from '@ledgercraft/contracts';

const DISABLED = 'The assistant is turned off. Use Invoices to continue.';
const UNAVAILABLE = 'The assistant is not configured.';
const FAILED = 'Something went wrong on our side. Nothing was saved. Please try again.';
const LIMITED = 'Assistant limit reached for this business. Use Invoices to continue.';
const INCOMPLETE = 'Add the missing details before saving.';
const MISSING = 'That proposal is not in this business.';
const DUE_BEFORE = "Due date can't be before the invoice date";
const EXPIRES_BEFORE = "Valid until date can't be before the quote date";

export class AssistantTurnFailure extends Error {
  readonly status: 500 | 502 | 504;
  readonly code: string;
  readonly conversationId: string;

  constructor(status: number, code: string, message: string, conversationId: string) {
    super(message);
    this.name = 'AssistantTurnFailure';
    this.status = status === 504 ? 504 : status === 502 ? 502 : 500;
    this.code = code;
    this.conversationId = conversationId;
  }
}

function assertEnabled(capabilities?: AppCapabilities) {
  if (!assistantEnabled(capabilities?.assistant)) throw apiError(403, 'ASSISTANT_DISABLED', DISABLED);
}

type DraftSourceLine = {
  description: string;
  quantity: string;
  rate: string | null;
  unit?: string | null;
  itemId?: string | null;
  taxRate?: string;
  taxCode?: 'standard_15' | 'zero_rated' | 'exempt';
};

type FieldError = { field: string; message: string };

type PricedDraft = {
  date: string;
  dueDate: string | null;
  taxInclusive: boolean | null;
  taxRate: string;
  lines: PreviewAssistantProposalResponse['lines'];
  subtotal: string | null;
  taxAmount: string | null;
  total: string | null;
  errors: FieldError[];
  request: CreateInvoiceRequest | null;
};

async function priceAssistantDraft(
  tx: Database,
  organisationId: string,
  proposal: AssistantProposal,
  edits: SaveAssistantDraftRequest['edits'],
): Promise<PricedDraft> {
  const issueDate = edits?.issueDate ?? proposal.date;
  const dueDate = edits?.dueDate ?? proposal.dueDate;
  const taxInclusive = edits?.taxInclusive ?? proposal.taxInclusive;
  const taxRate = edits?.taxRate ?? proposal.taxRate;
  const errors: FieldError[] = [];
  const dueBefore = proposal.kind === 'quote' ? EXPIRES_BEFORE : DUE_BEFORE;
  const customerId = edits?.customerId ?? proposal.customerId;
  const customer = customerId ? await getCustomer(tx, organisationId, customerId) : undefined;
  if (!customer) errors.push({ field: 'customerId', message: 'Choose a customer in this business.' });
  if (!dueDate) errors.push({ field: 'dueDate', message: proposal.kind === 'quote' ? 'Enter the last day the quote is valid' : 'Enter a due date' });
  else if (dueDate < issueDate) errors.push({ field: 'dueDate', message: dueBefore });
  if (taxInclusive == null) errors.push({ field: 'taxInclusive', message: 'Choose whether the price includes GST' });

  const source: DraftSourceLine[] = edits?.lines
    ? edits.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      rate: line.rate,
      unit: line.unit,
      itemId: line.itemId,
      taxRate: line.taxRate,
      taxCode: line.taxCode,
    }))
    : proposal.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      rate: line.rate,
      unit: line.unit,
      itemId: line.itemId,
      taxCode: line.taxCode,
    }));

  const lines: PricedDraft['lines'] = [];
  for (const [index, line] of source.entries()) {
    if (line.itemId && !await getItem(tx, organisationId, line.itemId)) {
      errors.push({ field: `lines.${index}.itemId`, message: 'That item is not in this business.' });
    }
    if (!line.rate) errors.push({ field: `lines.${index}.rate`, message: 'Enter a price' });
    lines.push({
      description: line.description,
      quantity: line.quantity,
      rate: line.rate,
      taxRate: line.taxRate ?? taxRate,
      tax: null,
      total: null,
    });
  }

  const blocking = errors.filter((error) => error.message !== dueBefore);
  let request: CreateInvoiceRequest | null = null;
  let subtotal: string | null = null;
  let taxAmount: string | null = null;
  let total: string | null = null;
  if (blocking.length === 0 && customer && dueDate && taxInclusive != null) {
    const notes = edits && 'notes' in edits ? (edits.notes ?? null) : proposal.notes;
    request = {
      customerId: customer.id,
      date: issueDate,
      dueDate,
      notes,
      taxInclusive,
      taxRate,
      currency: proposal.currency,
      status: 'draft',
      items: source.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        rate: line.rate ?? '',
        ...(line.unit ? { unit: line.unit } : {}),
        ...(line.taxCode ? { taxCode: line.taxCode } : {}),
        ...(line.taxRate !== undefined ? { taxes: [{ id: 'gst', name: 'GST', rate: line.taxRate }] } : {}),
      })),
    };
    const profile = await getBusinessProfile(tx, organisationId);
    const resolved = await resolveDocumentCurrency(tx, organisationId, request.currency, request.date);
    const totals = computeInvoiceTotals(request, profile?.defaultTaxRate ?? '0', resolved.currency.precision);
    totals.lines.forEach((line, index) => {
      const rate = decimal(line.taxes[0]?.rate ?? '0');
      const code = source[index]?.taxCode;
      if (rate.compare(0) === 0 && decimal(line.tax).compare(0) === 0 && code !== 'zero_rated' && code !== 'exempt') {
        errors.push({ field: `lines.${index}.taxCode`, message: 'Choose zero-rated or exempt for a line with no GST.' });
      }
    });
    subtotal = totals.subtotal;
    taxAmount = totals.taxAmount;
    total = totals.total;
    totals.lines.forEach((line, index) => {
      lines[index] = {
        description: line.description,
        quantity: line.quantity,
        rate: line.rate,
        taxRate: line.taxes[0]?.rate ?? '0',
        tax: line.tax,
        total: line.total,
      };
    });
  }

  return { date: issueDate, dueDate, taxInclusive, taxRate, lines, subtotal, taxAmount, total, errors, request };
}

const ASSISTANT_TOOL_EVENT_NAME = /^[a-z0-9_]{1,80}$/;

export type AssistantEventSink = (event: AssistantStreamEvent) => Promise<void> | void;

type WithoutSequence<T> = T extends unknown ? Omit<T, 'sequence'> : never;
type AssistantStreamDraft = WithoutSequence<AssistantStreamEvent>;

function cancelledTurn(): Error {
  return Object.assign(new Error('The assistant turn was cancelled.'), { name: 'AssistantCancelled' });
}

export class AssistantTurnInFlight {
  constructor(readonly status: AssistantTurnStatus) {}
}

function withTurnId<T extends { turnId?: string }>(body: T, turnId: string | undefined): T {
  return turnId ? { ...body, turnId } : body;
}

export async function completeAssistantForUser(
  db: Database,
  userId: string,
  input: AssistantTurnRequest,
  runtime: AssistantRuntime | undefined,
  capabilities: AppCapabilities | undefined,
  requestId: string,
  idempotency?: IdempotencyScope,
  workersAi?: WorkersAiBinding,
  schedule?: (work: Promise<void>) => void,
  events?: AssistantEventSink,
): Promise<AssistantTurnResponse | AssistantTurnInFlight | undefined> {
  assertEnabled(capabilities);
  if (!runtime?.model) throw apiError(503, 'ASSISTANT_UNAVAILABLE', UNAVAILABLE);
  const limits = resolveLimits(runtime);
  const now = runtime.now ?? new Date();
  const retentionDays = runtime.retentionDays ?? ASSISTANT_DEFAULTS.retentionDays;
  const openGate = () => withOrganisationTx(db, userId, async (tx, ctx) => {
    if (idempotency) {
      const existing = await getIdempotencyRecord(tx, ctx, idempotency);
      if (existing) {
        assertReplayMatches(existing.requestHash, idempotency.requestHash);
        const stored = assistantTurnResponseSchema.parse(existing.responseBody);
        const turn = stored.turnId ? undefined : await findAssistantTurnByIdempotency(tx, ctx.organisationId, userId, idempotency.key);
        return { kind: 'replay' as const, response: withTurnId(stored, turn?.id) };
      }
      const inflight = await findAssistantTurnByIdempotency(tx, ctx.organisationId, userId, idempotency.key);
      if (inflight) {
        if (inflight.status === 'completed' && inflight.parts.length > 0) {
          return {
            kind: 'replay' as const,
            response: { conversationId: inflight.conversationId, parts: inflight.parts, turnId: inflight.id },
          };
        }
        return { kind: 'inflight' as const, status: inflight };
      }
    }
    await purgeAssistantRetention(tx, ctx.organisationId, now, retentionDays);
    const usage = await usageSince(tx, ctx.organisationId, now);
    const reservedCost = decimal(limits.callReserveUsd).toFixed(6);
    if (usage.day >= limits.dailyMessages || usage.minute >= limits.perMinute || usage.cost.add(reservedCost).compare(limits.dailyCostUsd) > 0) {
      await insertAssistantEvent(tx, { organisationId: ctx.organisationId, userId, requestId, action: 'turn', outcome: 'limit' });
      return { kind: 'blocked' as const };
    }
    const conversationId = await ensureAssistantConversation(tx, ctx, input.conversationId);
    if (!conversationId) return { kind: 'missing' as const };
    const messageId = await insertAssistantPrompt(tx, ctx, conversationId, input.message);
    const titleThisTurn = await claimInitialAssistantTitle(tx, ctx, conversationId, requestId);
    const eventId = await insertAssistantEvent(tx, { organisationId: ctx.organisationId, userId, requestId, action: 'turn', outcome: 'reply', costUsd: reservedCost });
    const turnId = await insertAssistantTurn(tx, {
      organisationId: ctx.organisationId,
      userId,
      conversationId,
      requestId,
      idempotencyKey: idempotency?.key,
    });
    return { kind: 'ready' as const, conversationId, eventId, reservedCost, messageId, titleThisTurn, turnId };
  });
  let gate: Awaited<ReturnType<typeof openGate>>;
  try {
    gate = await openGate();
  } catch (error) {
    if (!idempotency || !isAssistantTurnIdempotencyConflict(error)) throw error;
    const existing = await withOrganisationTx(db, userId, (tx, ctx) => findAssistantTurnByIdempotency(tx, ctx.organisationId, userId, idempotency.key));
    if (!existing) throw error;
    gate = existing.status === 'completed' && existing.parts.length > 0
      ? { kind: 'replay' as const, response: { conversationId: existing.conversationId, parts: existing.parts, turnId: existing.id } }
      : { kind: 'inflight' as const, status: existing };
  }
  let sequence = 0;
  let clientGone = false;
  const cancelController = new AbortController();
  const emit = async (draft: AssistantStreamDraft) => {
    if (cancelController.signal.aborted) throw cancelledTurn();
    if (!events || clientGone) return;
    sequence += 1;
    try {
      await events(assistantStreamEventSchema.parse({ ...draft, sequence }));
    } catch (error) {
      if (cancelController.signal.aborted) throw cancelledTurn();
      clientGone = true;
      if (error instanceof Error && error.name === 'AssistantCancelled') throw error;
    }
  };
  const text = createTextCoalescer(async (chunk) => {
    const delta = chunk.slice(0, 4_000);
    if (delta) await emit({ type: 'text.delta', text: delta });
  });
  if (gate.kind === 'replay') {
    if (events) {
      await emit({
        type: 'turn.started',
        conversationId: gate.response.conversationId,
        ...(gate.response.turnId ? { turnId: gate.response.turnId } : {}),
      });
      await emit({
        type: 'turn.completed',
        conversationId: gate.response.conversationId,
        parts: gate.response.parts,
        ...(gate.response.turnId ? { turnId: gate.response.turnId } : {}),
      });
    }
    return gate.response;
  }
  if (gate.kind === 'inflight') {
    if (events) await emit({ type: 'turn.started', conversationId: gate.status.conversationId, turnId: gate.status.id });
    return new AssistantTurnInFlight(gate.status);
  }
  if (gate.kind === 'blocked') {
    if (events) {
      await emit({ type: 'turn.failed', code: 'ASSISTANT_LIMIT', message: LIMITED });
      return undefined;
    }
    throw apiError(429, 'ASSISTANT_LIMIT', LIMITED);
  }
  if (gate.kind === 'missing') {
    if (events) {
      await emit({ type: 'turn.failed', code: 'NOT_FOUND', message: 'Conversation not found' });
      return undefined;
    }
    throw apiError(404, 'NOT_FOUND', 'Conversation not found');
  }

  const scheduleTitle = () => {
    if (!gate.titleThisTurn || !schedule) return;
    schedule(nameInitialAssistantConversation({
      db,
      userId,
      conversationId: gate.conversationId,
      requestId,
      message: input.message,
      workersAi,
    }));
  };

  trackAssistantTurn(gate.turnId, cancelController);
  const progress: AssistantPart[] = [];
  try {
    await emit({ type: 'turn.started', conversationId: gate.conversationId, turnId: gate.turnId });
    const budget = resolveAssistantTurnBudget(runtime);
    const loop = await runAssistantLoop({
      db,
      userId,
      conversationId: gate.conversationId,
      currentMessageId: gate.messageId,
      message: input.message,
      pickedCustomerId: input.pickedCustomerId,
      model: runtime.model,
      now,
      maxSteps: budget.maxSteps,
      timeoutMs: budget.timeoutMs,
      signal: cancelController.signal,
      isCancelled: async () => {
        const current = await withOrganisationTx(db, userId, (tx, ctx) => getAssistantTurnForActor(tx, ctx.organisationId, userId, gate.turnId));
        return current?.status === 'cancelled';
      },
      onToolStart: async (name) => {
        if (ASSISTANT_TOOL_EVENT_NAME.test(name)) await emit({ type: 'tool.started', name });
      },
      onToolResult: async (parts) => {
        const visible = parts.filter((part) => part.type !== 'proposal');
        if (!visible.length) return;
        progress.push(...visible);
        await withOrganisationTx(db, userId, (tx, ctx) => saveAssistantTurnProgress(tx, ctx.organisationId, userId, gate.turnId, progress));
        await emit({ type: 'tool.result', parts: visible });
      },
    });
    await text.flush();
    const costUsd = tokenCostUsd(loop.inputTokens, loop.outputTokens, limits);
    const response: AssistantTurnResponse = { conversationId: gate.conversationId, parts: loop.parts, turnId: gate.turnId };
    await withOrganisationTx(db, userId, async (tx, ctx) => {
      const finished = await finishAssistantTurn(tx, ctx.organisationId, userId, gate.turnId, { status: 'completed', parts: loop.parts });
      if (!finished) throw cancelledTurn();
      await updateAssistantEvent(tx, ctx.organisationId, gate.eventId, {
        outcome: loop.outcome,
        toolNames: loop.toolNames,
        inputTokens: loop.inputTokens,
        outputTokens: loop.outputTokens,
        costUsd,
      });
      await storeAssistantTurn(tx, ctx, {
        conversationId: gate.conversationId,
        parts: loop.parts,
        proposal: loop.outcome === 'proposal' ? loop.proposal : undefined,
      });
      if (idempotency) await insertIdempotencyRecord(tx, ctx, idempotency, { status: 200, body: response });
    });
    scheduleTitle();
    const storedProposals = response.parts.filter((part) => part.type === 'proposal');
    if (storedProposals.length) await emit({ type: 'tool.result', parts: storedProposals });
    await emit({ type: 'turn.completed', conversationId: response.conversationId, parts: response.parts, turnId: gate.turnId });
    return response;
  } catch (error) {
    const cancelled = cancelController.signal.aborted || (error instanceof Error && error.name === 'AssistantCancelled');
    if (cancelled) {
      await withOrganisationTx(db, userId, (tx, ctx) => finishAssistantTurn(tx, ctx.organisationId, userId, gate.turnId, { status: 'cancelled' }));
      scheduleTitle();
      const status = await withOrganisationTx(db, userId, (tx, ctx) => getAssistantTurnForActor(tx, ctx.organisationId, userId, gate.turnId));
      return status ? new AssistantTurnInFlight(status) : undefined;
    }
    try {
      await text.flush();
    } catch (flushError) {
      if (!failureOutcome(error)) throw flushError;
    }
    const outcome = failureOutcome(error);
    if (outcome) {
      const code = errorCodeFromCause(error instanceof Error ? (error as { cause?: unknown }).cause : undefined, outcome === 'timeout' ? 'ASSISTANT_TIMEOUT' : 'ASSISTANT_OUTPUT_INVALID');
      const message = (error instanceof Error ? error.message : 'The assistant could not complete that. Nothing was saved.').slice(0, 500);
      await withOrganisationTx(db, userId, async (tx, ctx) => {
        await finishAssistantTurn(tx, ctx.organisationId, userId, gate.turnId, {
          status: 'failed',
          errorCode: code,
          errorMessage: message,
        });
        await updateAssistantEvent(tx, ctx.organisationId, gate.eventId, {
          outcome, toolNames: [], inputTokens: 0, outputTokens: 0, costUsd: gate.reservedCost,
        });
      });
    }
    scheduleTitle();
    if (!outcome) {
      // Anything unexpected still ends the turn, or the app would wait on it until it gives up. The details go to the log only.
      await withOrganisationTx(db, userId, (tx, ctx) => finishAssistantTurn(tx, ctx.organisationId, userId, gate.turnId, {
        status: 'failed', errorCode: 'ASSISTANT_FAILED', errorMessage: FAILED,
      })).catch(() => undefined);
      if (events) await emit({ type: 'turn.failed', code: 'ASSISTANT_FAILED', message: FAILED, conversationId: gate.conversationId });
      throw error;
    }
    const code = errorCodeFromCause(error instanceof Error ? (error as { cause?: unknown }).cause : undefined, outcome === 'timeout' ? 'ASSISTANT_TIMEOUT' : 'ASSISTANT_OUTPUT_INVALID');
    const status = outcome === 'timeout' ? 504 : 502;
    const message = (error instanceof Error ? error.message : 'The assistant could not complete that. Nothing was saved.').slice(0, 500);
    if (events) {
      await emit({ type: 'turn.failed', code, message, conversationId: gate.conversationId });
      return undefined;
    }
    throw new AssistantTurnFailure(status, code, message, gate.conversationId);
  } finally {
    stopTrackingAssistantTurn(gate.turnId);
  }
}

export async function readAssistantTurnForUser(db: Database, userId: string, turnId: string): Promise<AssistantTurnStatus | undefined> {
  const status = await withOrganisationTx(db, userId, (tx, ctx) => getAssistantTurnForActor(tx, ctx.organisationId, userId, turnId));
  return status ? assistantTurnStatusSchema.parse(status) : undefined;
}

export async function cancelAssistantTurnForUser(db: Database, userId: string, turnId: string): Promise<AssistantTurnStatus | undefined> {
  const status = await withOrganisationTx(db, userId, async (tx, ctx) => {
    const current = await getAssistantTurnForActor(tx, ctx.organisationId, userId, turnId);
    if (!current) return undefined;
    if (current.status === 'running' || current.status === 'queued') {
      await finishAssistantTurn(tx, ctx.organisationId, userId, turnId, { status: 'cancelled' });
      abortAssistantTurn(turnId);
      return getAssistantTurnForActor(tx, ctx.organisationId, userId, turnId);
    }
    return current;
  });
  return status ? assistantTurnStatusSchema.parse(status) : undefined;
}

function failureOutcome(error: unknown): Extract<AssistantOutcome, 'timeout' | 'invalid_output'> | undefined {
  if (!(error instanceof Error)) return undefined;
  const http = error as { cause?: { code?: string } };
  if (http.cause?.code === 'ASSISTANT_TIMEOUT') return 'timeout';
  if (http.cause?.code === 'ASSISTANT_OUTPUT_INVALID') return 'invalid_output';
  return undefined;
}

type SavedDraft = InvoiceDto | QuoteDto;

function parseSavedDraft(body: unknown): SavedDraft {
  return body && typeof body === 'object' && 'quoteNumber' in body ? quoteSchema.parse(body) : invoiceSchema.parse(body);
}

/** Saves the confirmed proposal as a draft invoice or a draft quote. Neither one is sent or posted. */
export async function saveAssistantDraftForUser(
  db: Database,
  userId: string,
  input: SaveAssistantDraftRequest,
  capabilities: AppCapabilities | undefined,
  idempotency: IdempotencyScope | undefined,
  requestId: string,
): Promise<SavedDraft> {
  assertEnabled(capabilities);
  const outcome = await withOrganisationTx(db, userId, async (tx, ctx) => {
    if (idempotency) {
      const existing = await getIdempotencyRecord(tx, ctx, idempotency);
      if (existing) {
        assertReplayMatches(existing.requestHash, idempotency.requestHash);
        return { kind: 'saved' as const, draft: parseSavedDraft(existing.responseBody) };
      }
    }
    const stored = await findProposal(tx, ctx.organisationId, input.proposalId, input.conversationId);
    if (!stored) return { kind: 'missing' as const };
    if (stored.savedInvoiceId) {
      const draft = await getInvoice(tx, ctx.organisationId, stored.savedInvoiceId)
        ?? await getQuote(tx, ctx.organisationId, stored.savedInvoiceId, aucklandToday());
      if (!draft) return { kind: 'missing' as const };
      if (idempotency) await insertIdempotencyRecord(tx, ctx, idempotency, { status: 201, body: draft });
      return { kind: 'saved' as const, draft };
    }
    if (!stored.proposal) return { kind: 'missing' as const };
    const priced = await priceAssistantDraft(tx, ctx.organisationId, stored.proposal, input.edits);
    if (!priced.request) {
      await insertAssistantEvent(tx, { organisationId: ctx.organisationId, userId, requestId, action: 'save_draft', outcome: 'incomplete', confirmed: false });
      return { kind: 'incomplete' as const };
    }
    if (priced.errors.length > 0) return { kind: 'invalid' as const, message: priced.errors[0]?.message ?? DUE_BEFORE };
    const draft = stored.proposal.kind === 'quote'
      ? await createQuoteInTx(tx, ctx, quoteRequest(priced.request))
      : await createInvoiceInTx(tx, ctx, priced.request);
    await markProposalSaved(tx, ctx.organisationId, stored.proposal.id, draft.id);
    await insertAssistantEvent(tx, {
      organisationId: ctx.organisationId, userId, requestId, action: 'save_draft', outcome: 'saved',
      confirmed: true, draftId: draft.id, toolNames: [stored.proposal.kind === 'quote' ? 'save_quote' : 'save_draft'],
    });
    if (idempotency) await insertIdempotencyRecord(tx, ctx, idempotency, { status: 201, body: draft });
    return { kind: 'saved' as const, draft };
  });
  if (outcome.kind === 'missing') throw apiError(404, 'NOT_FOUND', MISSING);
  if (outcome.kind === 'incomplete') throw apiError(422, 'PROPOSAL_INCOMPLETE', INCOMPLETE);
  if (outcome.kind === 'invalid') throw apiError(400, 'VALIDATION_ERROR', outcome.message);
  return outcome.draft;
}

function quoteRequest(request: CreateInvoiceRequest): CreateQuoteRequest {
  const { customerId, date, dueDate, notes, taxInclusive, taxRate, currency, items } = request;
  return { customerId, date, expiryDate: dueDate, notes, taxInclusive, taxRate, currency, items };
}

/**
 * Saves the expense on a confirmed card, always as pending, so it posts nothing until it is approved
 * on Expenses. The GST inside the amount comes from the invoice totals engine at the business rate.
 */
export async function saveAssistantExpenseForUser(
  db: Database,
  userId: string,
  input: SaveAssistantExpenseRequest,
  capabilities: AppCapabilities | undefined,
  idempotency: IdempotencyScope | undefined,
  requestId: string,
): Promise<ExpenseDto> {
  assertEnabled(capabilities);
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    if (idempotency) {
      const existing = await getIdempotencyRecord(tx, ctx, idempotency);
      if (existing) {
        assertReplayMatches(existing.requestHash, idempotency.requestHash);
        return expenseSchema.parse(existing.responseBody);
      }
    }
    const profile = await getBusinessProfile(tx, ctx.organisationId);
    const { baseCurrency } = await getLocalization(tx, ctx.organisationId);
    const { currency } = await resolveDocumentCurrency(tx, ctx.organisationId, baseCurrency, input.date);
    const taxAmount = input.gst === 'none' ? '0' : computeInvoiceTotals({
      taxInclusive: true,
      items: [{ description: input.description, quantity: '1', rate: input.amount }],
    }, profile?.defaultTaxRate ?? '0', currency.precision).taxAmount;
    const expense = await createExpenseInTx(tx, ctx, {
      description: input.description,
      amount: input.amount,
      taxAmount,
      currency: baseCurrency,
      expenseDate: input.date,
      status: 'pending',
      vendorName: input.vendorName,
      categoryId: input.categoryId,
    }, idempotency);
    await insertAssistantEvent(tx, {
      organisationId: ctx.organisationId, userId, requestId, action: 'save_draft', outcome: 'saved',
      confirmed: true, draftId: expense.id, toolNames: ['save_expense'],
    });
    return expense;
  });
}

export async function assistantStartersForUser(
  db: Database,
  userId: string,
  capabilities: AppCapabilities | undefined,
  now: Date,
): Promise<AssistantStartersResponse> {
  assertEnabled(capabilities);
  return withOrganisationTx(db, userId, (tx, ctx) => assistantStarters(tx, ctx.organisationId, now));
}

export async function previewAssistantProposalForUser(
  db: Database,
  userId: string,
  proposalId: string,
  input: PreviewAssistantProposalRequest,
  capabilities: AppCapabilities | undefined,
  previewPerMinute: number,
): Promise<PreviewAssistantProposalResponse> {
  assertEnabled(capabilities);
  const outcome = await withOrganisationTx(db, userId, async (tx, ctx) => {
    consumeAssistantPreview(ctx.organisationId, previewPerMinute);
    const stored = await findProposal(tx, ctx.organisationId, proposalId, input.conversationId);
    if (!stored?.proposal) return { kind: 'missing' as const };
    const priced = await priceAssistantDraft(tx, ctx.organisationId, stored.proposal, input.edits);
    return {
      kind: 'preview' as const,
      body: previewAssistantProposalResponseSchema.parse({
        proposalId: stored.proposal.id,
        date: priced.date,
        dueDate: priced.dueDate,
        taxInclusive: priced.taxInclusive,
        taxRate: priced.taxRate,
        lines: priced.lines,
        subtotal: priced.subtotal,
        taxAmount: priced.taxAmount,
        total: priced.total,
        errors: priced.errors,
      }),
    };
  });
  if (outcome.kind === 'missing') throw apiError(404, 'NOT_FOUND', MISSING);
  return outcome.body;
}
