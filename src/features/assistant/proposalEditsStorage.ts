import type { ProposalDraft, ProposalLineDraft } from './assistantDraft';

export const PROPOSAL_EDITS_VERSION = 1;
export const PROPOSAL_EDITS_DEBOUNCE_MS = 300;

export type ProposalEditsScope = {
  userId: string;
  organisationId: string;
  proposalId: string;
};

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export function proposalEditsKey(userId: string, organisationId: string, proposalId: string): string {
  return `ledgercraft.assistant.proposal-edits.v1.${userId}.${organisationId}.${proposalId}`;
}

function isLine(value: unknown): value is ProposalLineDraft {
  if (!value || typeof value !== 'object') return false;
  const line = value as ProposalLineDraft;
  return typeof line.description === 'string'
    && typeof line.quantity === 'string'
    && typeof line.rate === 'string'
    && typeof line.unit === 'string'
    && (line.itemId === null || typeof line.itemId === 'string');
}

function isDraft(value: unknown): value is ProposalDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as ProposalDraft;
  return (draft.customerId === null || typeof draft.customerId === 'string')
    && typeof draft.customerName === 'string'
    && typeof draft.issueDate === 'string'
    && typeof draft.dueDate === 'string'
    && (draft.taxInclusive === null || typeof draft.taxInclusive === 'boolean')
    && typeof draft.taxRate === 'string'
    && typeof draft.notes === 'string'
    && Array.isArray(draft.lines)
    && draft.lines.every(isLine);
}

export function proposalLineSignature(lines: { description?: string }[]): string {
  return `${lines.length}:${lines.map((line) => line.description ?? '').join('\u001f')}`;
}

export function encodeProposalEdits(scope: ProposalEditsScope, draft: ProposalDraft, lineSignature?: string): string {
  return JSON.stringify({
    version: PROPOSAL_EDITS_VERSION,
    userId: scope.userId,
    organisationId: scope.organisationId,
    proposalId: scope.proposalId,
    lineSignature,
    draft,
  });
}

export function decodeProposalEdits(raw: string | null, scope: ProposalEditsScope, expectedLineSignature?: string): ProposalDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      version?: unknown;
      userId?: unknown;
      organisationId?: unknown;
      proposalId?: unknown;
      lineSignature?: unknown;
      draft?: unknown;
    };
    if (parsed.version !== PROPOSAL_EDITS_VERSION) return null;
    if (parsed.userId !== scope.userId || parsed.organisationId !== scope.organisationId || parsed.proposalId !== scope.proposalId) return null;
    if (expectedLineSignature !== undefined && parsed.lineSignature !== expectedLineSignature) return null;
    return isDraft(parsed.draft) ? parsed.draft : null;
  } catch {
    return null;
  }
}

export function readProposalEdits(storage: Pick<StorageLike, 'getItem'>, scope: ProposalEditsScope, expectedLineSignature?: string): ProposalDraft | null {
  return decodeProposalEdits(storage.getItem(proposalEditsKey(scope.userId, scope.organisationId, scope.proposalId)), scope, expectedLineSignature);
}

export function writeProposalEdits(storage: Pick<StorageLike, 'setItem'>, scope: ProposalEditsScope, draft: ProposalDraft, lineSignature?: string): void {
  storage.setItem(proposalEditsKey(scope.userId, scope.organisationId, scope.proposalId), encodeProposalEdits(scope, draft, lineSignature));
}

export function clearProposalEdits(storage: Pick<StorageLike, 'removeItem'>, scope: ProposalEditsScope): void {
  storage.removeItem(proposalEditsKey(scope.userId, scope.organisationId, scope.proposalId));
}
