const running = new Map<string, AbortController>();

export function trackAssistantTurn(id: string, controller: AbortController): void {
  running.set(id, controller);
}

export function stopTrackingAssistantTurn(id: string): void {
  running.delete(id);
}

export function abortAssistantTurn(id: string): void {
  const controller = running.get(id);
  if (controller && !controller.signal.aborted) controller.abort('cancel');
}

export function isAssistantTurnIdempotencyConflict(error: unknown): boolean {
  const texts: string[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || value == null) return;
    if (typeof value === 'string') {
      texts.push(value);
      return;
    }
    if (value instanceof Error) {
      texts.push(value.message);
      visit(value.cause, depth + 1);
      return;
    }
    if (typeof value === 'object') {
      const record = value as { message?: unknown; cause?: unknown };
      visit(record.message, depth + 1);
      visit(record.cause, depth + 1);
    }
  };
  visit(error, 0);
  const text = texts.join(' ');
  return text.includes('assistant_turns_idempotency_uidx')
    || text.includes('UNIQUE constraint failed: assistant_turns.organisation_id, assistant_turns.user_id, assistant_turns.idempotency_key');
}
