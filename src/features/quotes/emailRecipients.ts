const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const MAX_RECIPIENTS = 5;

/** Splits a typed recipient list. The API validates the addresses again. */
export function parseEmailRecipients(value: string): { to: string[]; error: string | null } {
  const to = [...new Set(value.split(/[,;\s]+/).filter(Boolean))];
  if (to.length === 0) return { to, error: 'Enter an email address' };
  if (to.length > MAX_RECIPIENTS) return { to, error: `Send to ${MAX_RECIPIENTS} addresses or fewer` };
  const invalid = to.find((address) => !EMAIL.test(address));
  return { to, error: invalid ? `${invalid} is not a valid email address` : null };
}
