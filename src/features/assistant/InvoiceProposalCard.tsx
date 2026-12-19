import { useState } from 'react';
import type { AssistantProposal } from '@ledgercraft/contracts';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  canSaveDraft,
  customerNeedsPick,
  dueDateFormatError,
  issueDateFormatError,
  proposalIsDirty,
  screenMatchesPricedPreview,
  taxRateFormatError,
  type ProposalDraft,
} from './assistantDraft';
import { nextGuidedQuestion } from './guidedQuestion';
import { useProposalPreview, type ProposalPreviewState } from './useProposalPreview';

type InvoiceProposalCardProps = {
  proposal: AssistantProposal;
  draft: ProposalDraft;
  conversationId?: string;
  saving: boolean;
  onChange: (draft: ProposalDraft) => void;
  onSave: () => void;
};

function lineLabel(description: string, field: string) {
  return `${field} for ${description || 'line'}`;
}

function fieldMessage(preview: ProposalPreviewState, field: string) {
  if (preview.status !== 'ready') return undefined;
  return preview.preview.errors.find((error) => error.field === field)?.message;
}

function dayText(value: string) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
}

function moneyText(amount: string, currency: string) {
  return `${amount} ${currency}`;
}

export function InvoiceProposalCard({ proposal, draft, conversationId, saving, onChange, onSave }: InvoiceProposalCardProps) {
  const dirty = proposalIsDirty(proposal, draft);
  const preview = useProposalPreview(conversationId, proposal, draft);
  const priced = pricedTotals(preview, proposal, draft, dirty);
  const needsCustomer = customerNeedsPick(proposal, draft);
  const saveAllowed = canSaveDraft(proposal, draft);
  const knownFields = new Set([
    'customerId',
    'date',
    'issueDate',
    'dueDate',
    'taxInclusive',
    'taxRate',
    ...draft.lines.flatMap((_, index) => [`lines.${index}.description`, `lines.${index}.quantity`, `lines.${index}.rate`, `lines.${index}.itemId`]),
  ]);
  const otherErrors = preview.status === 'ready'
    ? preview.preview.errors.filter((error) => !knownFields.has(error.field))
    : [];

  const updateLine = (index: number, patch: Partial<ProposalDraft['lines'][number]>) => {
    onChange({
      ...draft,
      lines: draft.lines.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    });
  };

  const issueError = issueDateFormatError(proposal.date, draft.issueDate) ?? fieldMessage(preview, 'date') ?? fieldMessage(preview, 'issueDate');
  const dueError = dueDateFormatError(proposal.dueDate, draft.dueDate) ?? fieldMessage(preview, 'dueDate');
  const taxRateError = taxRateFormatError(proposal.taxRate, draft.taxRate) ?? fieldMessage(preview, 'taxRate');
  const taxTreatmentError = fieldMessage(preview, 'taxInclusive');
  const customerError = fieldMessage(preview, 'customerId');
  const [open, setOpen] = useState(false);
  // Missing details are asked one at a time in the chat. Open the form for typing mistakes, and for
  // a server error on a field that is drawn only inside it, so Save is never off without a reason.
  const serverFieldError = preview.status === 'ready'
    && preview.preview.errors.some((error) => knownFields.has(error.field))
    && nextGuidedQuestion(draft) === null;
  const hasFieldError = Boolean(issueDateFormatError(proposal.date, draft.issueDate)
    || dueDateFormatError(proposal.dueDate, draft.dueDate)
    || taxRateFormatError(proposal.taxRate, draft.taxRate)
    || serverFieldError);
  const expanded = open || hasFieldError;
  const detailsId = `proposal-details-${proposal.id}`;

  return (
    <section className="rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5" aria-label="Invoice proposal">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Invoice proposal</h2>
          <p className="mt-1 text-sm text-muted-foreground">Nothing is saved until you tap Save draft.</p>
        </div>
        <p className="text-sm font-medium text-foreground">{priced ? 'Priced by the server' : proposal.totals == null && !dirty && preview.status === 'idle' ? 'Incomplete' : 'Unconfirmed'}</p>
      </div>

      {preview.status === 'error' && (
        <p role="alert" className="mt-3 text-sm text-destructive">{preview.message}</p>
      )}
      {!priced && preview.status !== 'error' && (
        <p className="mt-3 text-sm text-muted-foreground">
          {preview.status === 'pending'
            ? 'Checking this edit with the server. Totals stay unconfirmed.'
            : preview.status === 'idle' && dirty
              ? 'Totals stay unconfirmed.'
              : 'The server has not priced this invoice yet.'}
        </p>
      )}

      <dl className="mt-4 space-y-1.5 text-sm" aria-label="Invoice summary">
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">For</dt>
          <dd className="font-medium text-foreground">{draft.customerName || 'Customer not chosen yet'}</dd>
        </div>
        {draft.lines.map((line, index) => (
          <div key={`summary-${index}`} className="flex gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">{index === 0 ? 'Work' : <span className="sr-only">Line {index + 1}</span>}</dt>
            <dd className="text-foreground">
              {line.quantity} × {line.description || 'line'}{line.rate.trim() ? ` @ ${line.rate}` : <span className="text-muted-foreground"> · price needed</span>}
            </dd>
          </div>
        ))}
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">GST</dt>
          <dd className="text-foreground">{draft.taxInclusive === null ? <span className="text-muted-foreground">Not set</span> : `${draft.taxRate}% ${draft.taxInclusive ? 'included' : 'added on top'}`}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">Due</dt>
          <dd className="text-foreground">{draft.dueDate ? dayText(draft.dueDate) : <span className="text-muted-foreground">Not set</span>}</dd>
        </div>
      </dl>
      {!hasFieldError && (
        <button
          type="button"
          className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setOpen((value) => !value)}
        >
          {expanded ? 'Hide details' : 'Edit details'}
          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      )}

      {expanded && <div id={detailsId}>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor={`customer-${proposal.id}`}>Customer</Label>
          <Input
            id={`customer-${proposal.id}`}
            value={draft.customerName}
            aria-invalid={Boolean(customerError)}
            aria-describedby={customerError ? `customer-error-${proposal.id}` : undefined}
            onChange={(event) => {
              const customerName = event.target.value;
              const restored = customerName === (proposal.customerName ?? '');
              onChange({ ...draft, customerName, customerId: restored ? proposal.customerId : null });
            }}
          />
          {needsCustomer && <p className="text-sm text-muted-foreground">Choose a customer from the suggestions before saving.</p>}
          {customerError && <p id={`customer-error-${proposal.id}`} className="text-sm text-destructive">{customerError}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`issue-${proposal.id}`}>Issue date</Label>
          <Input
            id={`issue-${proposal.id}`}
            type="date"
            value={draft.issueDate}
            aria-invalid={Boolean(issueError)}
            aria-describedby={issueError ? `issue-error-${proposal.id}` : undefined}
            onChange={(event) => onChange({ ...draft, issueDate: event.target.value })}
          />
          {issueError && <p id={`issue-error-${proposal.id}`} className="text-sm text-destructive">{issueError}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`due-${proposal.id}`}>Due date</Label>
          <Input
            id={`due-${proposal.id}`}
            type="date"
            value={draft.dueDate}
            aria-invalid={Boolean(dueError)}
            aria-describedby={dueError ? `due-error-${proposal.id}` : undefined}
            onChange={(event) => onChange({ ...draft, dueDate: event.target.value })}
          />
          {dueError && <p id={`due-error-${proposal.id}`} className="text-sm text-destructive">{dueError}</p>}
        </div>
      </div>

      <fieldset className="mt-4 space-y-2">
        <legend className="text-sm font-medium text-foreground">GST</legend>
        <div className="space-y-2">
          <Label htmlFor={`gst-rate-${proposal.id}`}>GST rate</Label>
          <Input
            id={`gst-rate-${proposal.id}`}
            inputMode="decimal"
            value={draft.taxRate}
            aria-invalid={Boolean(taxRateError)}
            aria-describedby={taxRateError ? `gst-rate-error-${proposal.id}` : undefined}
            onChange={(event) => onChange({ ...draft, taxRate: event.target.value })}
          />
          <p className="text-sm text-muted-foreground">Percent from 0 to 100. The server applies this rate.</p>
          {taxRateError && <p id={`gst-rate-error-${proposal.id}`} className="text-sm text-destructive">{taxRateError}</p>}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:gap-4">
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name={`gst-${proposal.id}`}
              checked={draft.taxInclusive === true}
              onChange={() => onChange({ ...draft, taxInclusive: true })}
            />
            Included in the price
          </label>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name={`gst-${proposal.id}`}
              checked={draft.taxInclusive === false}
              onChange={() => onChange({ ...draft, taxInclusive: false })}
            />
            Added on top
          </label>
        </div>
        {taxTreatmentError && <p className="text-sm text-destructive">{taxTreatmentError}</p>}
      </fieldset>

      <div className="mt-4 space-y-4">
        {draft.lines.map((line, index) => {
          const serverLine = preview.status === 'ready' ? preview.preview.lines[index] : undefined;
          const descriptionError = fieldMessage(preview, `lines.${index}.description`);
          const quantityError = fieldMessage(preview, `lines.${index}.quantity`);
          const rateError = fieldMessage(preview, `lines.${index}.rate`);
          const itemError = fieldMessage(preview, `lines.${index}.itemId`);
          return (
            <div key={`${proposal.id}-${index}`} className="grid gap-3 border-t border-border pt-4 sm:grid-cols-3">
              <div className="space-y-2 sm:col-span-3">
                <Label htmlFor={`desc-${proposal.id}-${index}`}>{lineLabel(line.description, 'Description')}</Label>
                <Input
                  id={`desc-${proposal.id}-${index}`}
                  value={line.description}
                  aria-invalid={Boolean(descriptionError)}
                  aria-describedby={descriptionError ? `desc-error-${proposal.id}-${index}` : undefined}
                  onChange={(event) => updateLine(index, { description: event.target.value })}
                />
                {descriptionError && <p id={`desc-error-${proposal.id}-${index}`} className="text-sm text-destructive">{descriptionError}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor={`qty-${proposal.id}-${index}`}>{lineLabel(line.description, 'Quantity')}</Label>
                <Input
                  id={`qty-${proposal.id}-${index}`}
                  inputMode="decimal"
                  value={line.quantity}
                  aria-invalid={Boolean(quantityError)}
                  aria-describedby={quantityError ? `qty-error-${proposal.id}-${index}` : undefined}
                  onChange={(event) => updateLine(index, { quantity: event.target.value })}
                />
                {quantityError && <p id={`qty-error-${proposal.id}-${index}`} className="text-sm text-destructive">{quantityError}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor={`rate-${proposal.id}-${index}`}>{lineLabel(line.description, 'Rate')}</Label>
                <Input
                  id={`rate-${proposal.id}-${index}`}
                  inputMode="decimal"
                  value={line.rate}
                  aria-invalid={Boolean(rateError)}
                  aria-describedby={rateError ? `rate-error-${proposal.id}-${index}` : undefined}
                  onChange={(event) => updateLine(index, { rate: event.target.value })}
                />
                {rateError && <p id={`rate-error-${proposal.id}-${index}`} className="text-sm text-destructive">{rateError}</p>}
              </div>
              <div className="self-end space-y-1">
                <p className="text-sm text-muted-foreground">{line.unit ? `Unit ${line.unit}` : 'No unit'}</p>
                {priced && serverLine?.total ? <p className="text-sm font-medium tabular-nums text-foreground">Line total {moneyText(serverLine.total, proposal.currency)}</p> : null}
                {itemError && <p className="text-sm text-destructive">{itemError}</p>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 space-y-2">
        <Label htmlFor={`notes-${proposal.id}`}>Notes</Label>
        <textarea
          id={`notes-${proposal.id}`}
          value={draft.notes}
          onChange={(event) => onChange({ ...draft, notes: event.target.value })}
          className="flex min-h-20 w-full rounded-xl border border-transparent bg-muted/80 px-3.5 py-2 text-base text-foreground focus-visible:border-primary/35 focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      </div>}

      {otherErrors.map((error) => (
        <p key={error.field} className="mt-3 text-sm text-destructive">{error.message}</p>
      ))}

      {priced && (
        <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="font-medium tabular-nums text-foreground">{moneyText(priced.subtotal, proposal.currency)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">GST</dt>
            <dd className="font-medium tabular-nums text-foreground">{moneyText(priced.taxAmount, proposal.currency)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Total</dt>
            <dd className="font-medium tabular-nums text-foreground">{moneyText(priced.total, proposal.currency)}</dd>
          </div>
        </dl>
      )}

      <div className="mt-5">
        <Button type="button" onClick={onSave} disabled={saving || !saveAllowed}>
          {saving ? 'Saving draft' : 'Save draft'}
        </Button>
      </div>
    </section>
  );
}

function pricedTotals(
  preview: ProposalPreviewState,
  proposal: AssistantProposal,
  draft: ProposalDraft,
  dirty: boolean,
): { subtotal: string; taxAmount: string; total: string } | null {
  if (preview.status === 'ready') {
    const body = preview.preview;
    const matches = body.date != null && body.taxRate != null && screenMatchesPricedPreview(proposal, draft, {
      date: body.date,
      dueDate: body.dueDate ?? null,
      taxRate: body.taxRate,
    });
    if (matches && body.subtotal != null && body.taxAmount != null && body.total != null) {
      return { subtotal: body.subtotal, taxAmount: body.taxAmount, total: body.total };
    }
    return null;
  }
  const stored = proposal.totals;
  if (preview.status === 'idle' && !dirty && stored?.subtotal && stored.taxAmount && stored.total) {
    return { subtotal: stored.subtotal, taxAmount: stored.taxAmount, total: stored.total };
  }
  return null;
}
