import { describe, expect, it } from 'vitest';
import { draftFromProposal, type ProposalDraft } from './assistantDraft';
import {
  clearProposalEdits,
  decodeProposalEdits,
  encodeProposalEdits,
  proposalEditsKey,
  readProposalEdits,
  writeProposalEdits,
} from './proposalEditsStorage';

const proposalId = '11111111-1111-4111-8111-111111111111';
const scope = { userId: 'user-1', organisationId: 'org-1', proposalId };

function draft(): ProposalDraft {
  const base = draftFromProposal({
    id: proposalId,
    kind: 'invoice',
    status: 'ready',
    customerId: '22222222-2222-4222-8222-222222222222',
    customerName: 'Sarah Chen',
    date: '2026-11-09',
    dueDate: '2026-11-13',
    taxInclusive: true,
    taxRate: '15',
    currency: 'NZD',
    notes: null,
    lines: [{ description: 'Plumbing', quantity: '3', rate: '120.00', unit: 'h', itemId: null, missing: [] }],
    missing: [],
    totals: null,
    actions: { saveDraft: true, send: false },
  });
  base.lines[0] = { ...base.lines[0], rate: '80.00' };
  return base;
}

describe('proposal edit storage', () => {
  it('writes an edited rate and reads it back for the same business', () => {
    const storage = localStorage;
    storage.clear();
    writeProposalEdits(storage, scope, draft());
    expect(readProposalEdits(storage, scope)?.lines[0]?.rate).toBe('80.00');
    expect(proposalEditsKey(scope.userId, scope.organisationId, proposalId)).toContain('org-1');
  });

  it('does not apply edits stored for another organisation or another user', () => {
    const encoded = encodeProposalEdits(scope, draft(), '1:Plumbing');
    expect(decodeProposalEdits(encoded, { ...scope, organisationId: 'org-2' }, '1:Plumbing')).toBeNull();
    expect(decodeProposalEdits(encoded, { ...scope, userId: 'user-2' }, '1:Plumbing')).toBeNull();
  });

  it('drops stored lines when the proposal line list changed', () => {
    const encoded = encodeProposalEdits(scope, draft(), '1:Plumbing');
    expect(decodeProposalEdits(encoded, scope, '2:Plumbing\u001fParts')).toBeNull();
    expect(decodeProposalEdits(encoded, scope, '1:Plumbing')?.lines[0]?.rate).toBe('80.00');
  });

  it('ignores an unknown version and corrupt JSON', () => {
    const encoded = JSON.parse(encodeProposalEdits(scope, draft())) as { version: number };
    encoded.version = 99;
    expect(decodeProposalEdits(JSON.stringify(encoded), scope)).toBeNull();
    expect(decodeProposalEdits('{', scope)).toBeNull();
    expect(decodeProposalEdits(JSON.stringify({ version: 1, ...scope, draft: { lines: 'nope' } }), scope)).toBeNull();
  });

  it('clears the stored edits after a successful save', () => {
    const storage = localStorage;
    storage.clear();
    writeProposalEdits(storage, scope, draft());
    clearProposalEdits(storage, scope);
    expect(readProposalEdits(storage, scope)).toBeNull();
  });
});
