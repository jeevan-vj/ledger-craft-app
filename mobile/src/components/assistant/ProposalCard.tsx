import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { AssistantProposal } from '@ledgercraft/contracts';
import { AppPressable, ModernInput, PillButton } from '@/components/ui';
import type { ProposalDraft } from '@/features/assistant/model/proposalDraft';
import {
  draftHasEdits,
  draftReadyToSave,
  dueDateFormatError,
  issueDateFormatError,
  screenMatchesPricedPreview,
  rateText,
  stepQuantity,
  taxRateFormatError,
} from '@/features/assistant/model/proposalDraft';
import { useProposalPreview, type ProposalPreviewState } from '@/features/assistant/model/useProposalPreview';
import { nextGuidedQuestion } from '@/features/assistant/model/guidedQuestion';
import { useTheme } from '@/theme';
import { AddLine, dayText } from './ChatCards';

type ProposalCardProps = Readonly<{
  proposal: AssistantProposal;
  draft: ProposalDraft;
  conversationId?: string;
  saving: boolean;
  onChange: (draft: ProposalDraft) => void;
  onSave: () => void;
}>;

function fieldMessage(preview: ProposalPreviewState, field: string) {
  if (preview.status !== 'ready') return undefined;
  return preview.preview.errors.find((error) => error.field === field)?.message;
}

function moneyText(amount: string, currency: string) {
  return `${amount} ${currency}`;
}

function SummaryRow({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.summaryRow}>
      <Text style={[theme.type.subhead, styles.summaryLabel]}>{label}</Text>
      <Text style={[theme.type.body, styles.headerText, muted ? { color: theme.colors.textSecondary } : null]}>{value}</Text>
    </View>
  );
}

function StepButton({ icon, label, onPress }: { icon: 'minus' | 'plus'; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <AppPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.step, { minHeight: theme.control.touchTarget, backgroundColor: theme.colors.accentFill, opacity: pressed ? 0.7 : 1 }]}
    >
      <Feather name={icon} size={18} color={theme.colors.accentText} />
    </AppPressable>
  );
}

export function ProposalCard({ proposal, draft, conversationId, saving, onChange, onSave }: ProposalCardProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const quote = proposal.kind === 'quote';
  const noun = quote ? 'Quote' : 'Invoice';
  const dueLabel = quote ? 'Valid until' : 'Due date';
  const dirty = draftHasEdits(proposal, draft);
  const ready = draftReadyToSave(draft);
  const preview = useProposalPreview(conversationId, proposal, draft);
  const priced = pricedTotals(preview, proposal, draft, dirty);
  const unconfirmed = dirty || preview.status === 'pending' || preview.status === 'error';
  const issueError = issueDateFormatError(proposal.date, draft.issueDate) ?? fieldMessage(preview, 'date') ?? fieldMessage(preview, 'issueDate');
  const dueError = dueDateFormatError(proposal.dueDate, draft.dueDate) ?? fieldMessage(preview, 'dueDate');
  const rateError = taxRateFormatError(proposal.taxRate, draft.taxRate) ?? fieldMessage(preview, 'taxRate');
  // Missing details are asked one at a time in the chat. A mistake in a field opens the form, so Save is never off without a reason.
  const formatError = issueDateFormatError(proposal.date, draft.issueDate) ?? dueDateFormatError(proposal.dueDate, draft.dueDate) ?? taxRateFormatError(proposal.taxRate, draft.taxRate);
  const mustShow = Boolean(formatError) || (preview.status === 'ready' && preview.preview.errors.length > 0 && nextGuidedQuestion(draft) === null);
  const expanded = open || mustShow;
  // Stays open once opened by a mistake, so correcting it does not close the form mid-typing.
  useEffect(() => { if (mustShow) setOpen(true); }, [mustShow]);
  const updateLine = (index: number, patch: Partial<ProposalDraft['lines'][number]>) => {
    onChange({
      ...draft,
      lines: draft.lines.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    });
  };

  return (
    <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      <View style={styles.header}>
        <View style={[styles.headerIcon, { backgroundColor: theme.colors.accentFill }]}>
          <Feather name="file-text" size={16} color={theme.colors.accentText} />
        </View>
        <View style={styles.headerText}>
          <Text style={theme.type.headline}>{noun} draft</Text>
          <Text style={theme.type.footnote}>Nothing is saved until you tap Save draft.</Text>
        </View>
        <View style={[styles.badge, { backgroundColor: ready ? theme.colors.successFill : theme.colors.warningFill }]}>
          <Text style={[theme.type.caption, { color: ready ? theme.colors.success : theme.colors.warning }]}>{ready ? 'Ready' : 'Needs details'}</Text>
        </View>
      </View>
      <View accessibilityLabel={`${noun} summary`} style={styles.summary}>
        <SummaryRow label="For" value={draft.customerName ?? 'Customer needed'} muted={!draft.customerName} />
        {draft.lines.map((line, index) => (
          <SummaryRow key={`summary-${index}`} label={index === 0 ? 'Work' : ''} value={`${line.quantity} × ${line.description || 'line'}${line.rate.trim() ? ` @ ${rateText(line.rate)}` : ' · price needed'}`} />
        ))}
        <SummaryRow label="GST" value={draft.taxInclusive === null ? 'Not set' : `${draft.taxRate}% ${draft.taxInclusive ? 'included' : 'added on top'}`} muted={draft.taxInclusive === null} />
        <SummaryRow label={quote ? 'Valid to' : 'Due'} value={draft.dueDate ? dayText(draft.dueDate) : 'Not set'} muted={!draft.dueDate} />
      </View>
      {fieldMessage(preview, 'customerId') ? <Text style={[theme.type.footnote, { color: theme.colors.danger }]}>{fieldMessage(preview, 'customerId')}</Text> : null}
      <View style={styles.actions}>
        {draft.lines.length < 20 ? <AddLine onAdd={(line) => onChange({ ...draft, lines: [...draft.lines, line] })} /> : null}
        {mustShow ? null : <PillButton label={open ? 'Hide details' : 'Edit details'} variant="ghost" onPress={() => setOpen((value) => !value)} />}
      </View>
      {expanded ? <>
      <ModernInput
        label="Issue date"
        value={draft.issueDate}
        onChangeText={(issueDate) => onChange({ ...draft, issueDate })}
        placeholder="YYYY-MM-DD"
        autoCapitalize="none"
        keyboardType="numbers-and-punctuation"
        error={issueError}
        accessibilityHint={issueError ?? 'Calendar day the server uses as the invoice date'}
      />
      <ModernInput
        label={dueLabel}
        value={draft.dueDate}
        onChangeText={(dueDate) => onChange({ ...draft, dueDate })}
        placeholder="YYYY-MM-DD"
        autoCapitalize="none"
        keyboardType="numbers-and-punctuation"
        error={dueError}
        accessibilityHint={dueError ?? 'Calendar day from the server, or a day you type'}
      />
      <View style={styles.gst}>
        <PillButton
          label="Prices include GST"
          variant={draft.taxInclusive === true ? 'primary' : 'secondary'}
          onPress={() => onChange({ ...draft, taxInclusive: true })}
        />
        <PillButton
          label="Prices exclude GST"
          variant={draft.taxInclusive === false ? 'primary' : 'secondary'}
          onPress={() => onChange({ ...draft, taxInclusive: false })}
        />
      </View>
      <ModernInput
        label="GST rate"
        value={draft.taxRate}
        onChangeText={(taxRate) => onChange({ ...draft, taxRate })}
        keyboardType="decimal-pad"
        error={rateError}
        accessibilityHint={rateError ?? 'GST percent from 0 to 100. The server applies this rate.'}
      />
      {fieldMessage(preview, 'taxInclusive') ? <Text style={[theme.type.footnote, { color: theme.colors.danger }]}>{fieldMessage(preview, 'taxInclusive')}</Text> : null}
      {draft.lines.map((line, index) => {
        const lineName = line.description || `line ${index + 1}`;
        const serverLine = preview.status === 'ready' ? preview.preview.lines[index] : undefined;
        return (
          <View key={`line-${index}`} style={[styles.line, { borderColor: theme.colors.separator }]}>
            <ModernInput
              label={`Description ${index + 1}`}
              value={line.description}
              onChangeText={(description) => updateLine(index, { description })}
              error={fieldMessage(preview, `lines.${index}.description`)}
            />
            <View style={styles.quantity}>
              <StepButton icon="minus" label={`Less ${lineName}`} onPress={() => updateLine(index, { quantity: stepQuantity(line.quantity, -1) })} />
              <View style={styles.headerText}>
                <ModernInput
                  label={`Quantity for ${lineName}`}
                  value={line.quantity}
                  onChangeText={(quantity) => updateLine(index, { quantity })}
                  keyboardType="decimal-pad"
                  error={fieldMessage(preview, `lines.${index}.quantity`)}
                />
              </View>
              <StepButton icon="plus" label={`More ${lineName}`} onPress={() => updateLine(index, { quantity: stepQuantity(line.quantity, 1) })} />
            </View>
            <ModernInput
              label={`Rate for ${lineName}`}
              value={line.rate}
              onChangeText={(rate) => updateLine(index, { rate })}
              keyboardType="decimal-pad"
              placeholder="Rate"
              error={fieldMessage(preview, `lines.${index}.rate`)}
            />
            {fieldMessage(preview, `lines.${index}.itemId`) ? <Text style={[theme.type.footnote, { color: theme.colors.danger }]}>{fieldMessage(preview, `lines.${index}.itemId`)}</Text> : null}
            {priced && serverLine?.total ? <Text style={theme.type.subhead}>Line total {moneyText(serverLine.total, proposal.currency)}</Text> : null}
            {draft.lines.length > 1 ? <PillButton label={`Remove ${lineName}`} variant="ghost" onPress={() => onChange({ ...draft, lines: draft.lines.filter((_, lineIndex) => lineIndex !== index) })} /> : null}
          </View>
        );
      })}
      <ModernInput
        label="Notes"
        value={draft.notes}
        onChangeText={(notes) => onChange({ ...draft, notes })}
      />
      </> : null}
      {priced ? (
        <View accessibilityLabel={`Total ${moneyText(priced.total, proposal.currency)}`} style={[styles.totals, { borderTopColor: theme.colors.separator }]}>
          <Text style={theme.type.subhead}>Subtotal {moneyText(priced.subtotal, proposal.currency)}</Text>
          <Text style={theme.type.subhead}>GST {moneyText(priced.taxAmount, proposal.currency)}</Text>
          <Text style={[theme.type.headline, styles.total]}>{moneyText(priced.total, proposal.currency)}</Text>
        </View>
      ) : (
        <View style={[styles.totals, { borderTopColor: theme.colors.separator }]}>
          <Text style={[theme.type.headline, { color: theme.colors.warning }]}>{unconfirmed ? 'Unconfirmed' : 'Incomplete'}</Text>
          {preview.status === 'error' ? <Text accessibilityRole="alert" style={[theme.type.subhead, { color: theme.colors.danger }]}>{preview.message}</Text> : (
            <Text style={theme.type.subhead}>
              {preview.status === 'pending'
                ? 'Checking this edit with the server. Totals stay unconfirmed.'
                : dirty
                  ? 'Totals stay unconfirmed.'
                  : 'The total shows once the details are complete.'}
            </Text>
          )}
        </View>
      )}
      <PillButton label="Save draft" disabled={!ready || saving} loading={saving} onPress={onSave} />
    </View>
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
  if (preview.status === 'idle' && !dirty && proposal.totals) return proposal.totals;
  return null;
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 2 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  summary: { gap: 6 },
  summaryRow: { flexDirection: 'row', gap: 10 },
  summaryLabel: { width: 64 },
  actions: { gap: 8 },
  quantity: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  step: { width: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  gst: { gap: 8 },
  line: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  totals: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 2 },
  total: { fontVariant: ['tabular-nums'] },
});
