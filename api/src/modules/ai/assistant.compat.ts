import type { AssistantPart } from '@ledgercraft/contracts';

/**
 * Installed mobile apps validate every reply part strictly, so a part type or
 * field they do not know fails the whole turn. A client lists the newer parts
 * it can show in `?parts=`; anything it does not list is dropped, stripped, or
 * sent as plain text instead.
 */
export type ClientParts = { newCustomer: boolean; suggestedReplies: boolean; actionCards: boolean };

export function clientPartsFromQuery(value: string | undefined): ClientParts {
  const listed = new Set((value ?? '').split(',').map((entry) => entry.trim()));
  return { newCustomer: listed.has('new_customer'), suggestedReplies: listed.has('suggested_replies'), actionCards: listed.has('action_cards') };
}

const NO_CUSTOMERS_TEXT = "You don't have any customers yet. Add one under Customers, then ask again.";

function newCustomerText(name: string): string {
  return name ? `${name} isn't a customer yet. Add them under Customers, then ask again.` : NO_CUSTOMERS_TEXT;
}

function isCurrent(client: ClientParts): boolean {
  return client.newCustomer && client.suggestedReplies && client.actionCards;
}

const UPDATE_APP_TEXT = 'Update the app to finish this here, or use the screen below.';

/** Cards and quote proposals need a newer app, so an older one gets the screen that does the same job. */
function withoutActionCard(part: AssistantPart): AssistantPart[] | null {
  if (part.type === 'proposal' && part.proposal.kind === 'quote') {
    return [{ type: 'text', text: UPDATE_APP_TEXT }, { type: 'link', href: '/quotes', label: 'Quotes' }];
  }
  if (part.type !== 'card') return null;
  if (part.card.kind === 'expense') return [{ type: 'text', text: UPDATE_APP_TEXT }, { type: 'link', href: '/expenses', label: 'Expenses' }];
  const label = part.card.kind === 'invoice' ? 'Open invoice' : `${part.card.invoiceNumber} · ${part.card.customerName}`.slice(0, 80);
  return [{ type: 'text', text: UPDATE_APP_TEXT }, { type: 'link', href: `/invoices/${part.card.invoiceId}`, label }];
}

export function partsForClient(parts: AssistantPart[], client: ClientParts): AssistantPart[] {
  if (isCurrent(client)) return parts;
  let toldToUpdate = false;
  const rewritten = parts.flatMap((part): AssistantPart[] => {
    const plain = client.actionCards ? null : withoutActionCard(part);
    if (plain) {
      // Several reminders need the note once and a link each.
      const shown = toldToUpdate ? plain.slice(1) : plain;
      toldToUpdate = true;
      return shown;
    }
    if (part.type === 'new_customer') {
      // Older clients require a non-empty name, so the "no customers yet" offer is text for them.
      if (!client.newCustomer || (!client.suggestedReplies && !part.name)) return [{ type: 'text', text: newCustomerText(part.name) }];
      return [part];
    }
    if (client.suggestedReplies) return [part];
    if (part.type === 'suggested_replies') return [];
    if (part.type === 'quick_picks') {
      return [{
        type: 'quick_picks',
        field: part.field,
        prompt: part.prompt,
        options: part.options.map((option) => ({ id: option.id, label: option.label })),
      }];
    }
    return [part];
  });
  // Replies and stream results must carry at least one part.
  return rewritten.length || !parts.length ? rewritten : [{ type: 'text', text: 'Tell me what you want to do next.' }];
}

/** Rewrites `parts` on any reply, turn status or stream event that carries them. */
export function withPartsForClient<T>(body: T, client: ClientParts): T {
  if (isCurrent(client) || !body || typeof body !== 'object' || !('parts' in body) || !Array.isArray(body.parts)) return body;
  return { ...body, parts: partsForClient(body.parts as AssistantPart[], client) };
}
