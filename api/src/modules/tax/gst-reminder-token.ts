import { createHmac, timingSafeEqual } from 'node:crypto';

const PURPOSE = 'gst-reminder';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** The organisation id comes first so the Worker can route to that company's ledger. */
const TOKEN = new RegExp(`^(${UUID})\\.(${UUID})\\.${PURPOSE}\\.([a-f0-9]{64})$`);

export type GstReminderRecipientRef = { organisationId: string; userId: string };

/**
 * Signs with BETTER_AUTH_SECRET, which production already requires. There is no fallback:
 * without a secret no reminder is sent and no unsubscribe link is accepted.
 */
export function gstReminderSecretFromEnv(env: { BETTER_AUTH_SECRET?: string }): string | null {
  return env.BETTER_AUTH_SECRET?.trim() || null;
}

function signature(secret: string, ref: GstReminderRecipientRef): string {
  // The prefix keeps this signature apart from every other use of the same secret.
  return createHmac('sha256', secret).update(`${PURPOSE}:unsubscribe:v1:${ref.organisationId}:${ref.userId}`).digest('hex');
}

/** Deterministic, so a retried email has the same body as the first attempt. It does not expire. */
export function signGstReminderToken(secret: string, ref: GstReminderRecipientRef): string {
  return `${ref.organisationId}.${ref.userId}.${PURPOSE}.${signature(secret, ref)}`;
}

export function verifyGstReminderToken(secret: string, token: string): GstReminderRecipientRef | null {
  const match = TOKEN.exec(token);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const ref = { organisationId: match[1], userId: match[2] };
  const expected = Buffer.from(signature(secret, ref), 'hex');
  const actual = Buffer.from(match[3], 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? ref : null;
}
