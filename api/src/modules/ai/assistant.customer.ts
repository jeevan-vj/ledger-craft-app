/** What the owner said and tapped, used to check the customer a model put on an invoice or quote. */
export type OwnerWords = {
  message: string;
  /** Earlier messages from the owner, newest first. */
  earlier: readonly string[];
  /** Tapped on the card this message continues. */
  pickedId?: string;
  /** Already on the draft from an earlier turn. */
  draftId?: string;
  /** The customer was looked up from a tap, not chosen by a model. */
  exact?: boolean;
};

type Named = { id: string; name: string };

const wordsOf = (text: string): string[] => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);

/**
 * A model that is unsure which Sarah was meant picks one. That must never reach an invoice:
 * the customer is the one the owner tapped or clearly named, and anything else is asked.
 */
export function ownersCustomer<T extends Named>(guess: T | undefined, all: readonly T[], owner: OwnerWords): { customer?: T; ask?: T[] } {
  const said = new Set(wordsOf(owner.message));
  const picked = all.find((row) => row.id === owner.pickedId);
  const onDraft = all.find((row) => row.id === owner.draftId);
  if (!guess) return picked ? { customer: picked } : {};
  if (guess.id === picked?.id) return { customer: guess };
  const names = wordsOf(guess.name);
  if (picked) {
    const other = wordsOf(picked.name);
    // Only a word that is in the new name and not in the tapped one is a change of mind.
    return { customer: names.some((word) => said.has(word) && !other.includes(word)) ? guess : picked };
  }
  if (onDraft && !names.some((word) => said.has(word))) return { customer: onDraft };
  if (owner.exact) return { customer: guess };
  const source = [owner.message, ...owner.earlier].map(wordsOf).find((words) => names.some((name) => words.includes(name)));
  const shared = source ? names.filter((name) => source.includes(name)) : names;
  const alike = all.filter((row) => row.id !== guess.id && shared.every((name) => wordsOf(row.name).includes(name)));
  return alike.length ? { ask: [guess, ...alike] } : { customer: guess };
}
