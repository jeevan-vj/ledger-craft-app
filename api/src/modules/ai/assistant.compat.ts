import type { AssistantPart } from '@ledgercraft/contracts';

/**
 * Installed mobile apps validate every reply part strictly, so a part type they
 * do not know fails the whole turn. A client lists the newer parts it can show
 * in `?parts=`; anything it does not list is sent as plain text instead.
 */
export type ClientParts = { newCustomer: boolean };

export function clientPartsFromQuery(value: string | undefined): ClientParts {
  const listed = new Set((value ?? '').split(',').map((entry) => entry.trim()));
  return { newCustomer: listed.has('new_customer') };
}

export function partsForClient(parts: AssistantPart[], client: ClientParts): AssistantPart[] {
  if (client.newCustomer) return parts;
  return parts.map((part) => (part.type === 'new_customer'
    ? { type: 'text', text: `${part.name} isn't a customer yet. Add them under Customers, then ask again.` }
    : part));
}

/** Rewrites `parts` on any reply, turn status or stream event that carries them. */
export function withPartsForClient<T>(body: T, client: ClientParts): T {
  if (client.newCustomer || !body || typeof body !== 'object' || !('parts' in body) || !Array.isArray(body.parts)) return body;
  return { ...body, parts: partsForClient(body.parts as AssistantPart[], client) };
}
