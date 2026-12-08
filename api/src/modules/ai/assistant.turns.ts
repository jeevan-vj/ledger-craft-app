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
