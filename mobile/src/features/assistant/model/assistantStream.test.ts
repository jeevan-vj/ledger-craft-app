import type { AssistantStreamEvent } from '@ledgercraft/contracts';
import { applyAssistantStreamEvent, takeAssistantSseEvents, type AssistantLive } from './assistantStream';

const conversationId = '33333333-3333-4333-8333-333333333333';

function frame(event: Record<string, unknown>): string {
  return `id: ${String(event.sequence)}\nevent: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
}

describe('assistant event stream parser', () => {
  it('keeps a split fixture chunk until the event is complete', () => {
    const seen: string[] = [];
    const first = frame({ sequence: 1, type: 'turn.started', conversationId });
    const second = frame({ sequence: 2, type: 'text.delta', text: 'Checking the books' });
    const splitAt = first.length + 20;
    const opening = `${first}${second}`.slice(0, splitAt);
    const rest = `${first}${second}`.slice(splitAt);
    const partial = takeAssistantSseEvents(opening, (event) => seen.push(event.type), false);
    expect(seen).toEqual(['turn.started']);
    const done = takeAssistantSseEvents(`${partial.rest}${rest}`, (event) => seen.push(event.type), true);
    expect(seen).toEqual(['turn.started', 'text.delta']);
    expect(done.response).toBeUndefined();
  });

  it('shows tool progress and partial text before the final card', () => {
    const events: AssistantStreamEvent[] = [
      { sequence: 2, type: 'tool.started', name: 'list_outstanding' },
      { sequence: 3, type: 'text.delta', text: 'Checking the books' },
      { sequence: 4, type: 'tool.result', parts: [{ type: 'text', text: 'No outstanding invoices.' }] },
    ];
    const live = events.reduce<AssistantLive>((current, event) => applyAssistantStreamEvent(current, event), { parts: [], preview: '' });
    expect(live.status).toBe('Using list_outstanding');
    expect(live.preview).toBe('Checking the books');
    expect(live.parts).toEqual([{ type: 'text', text: 'No outstanding invoices.' }]);
    const finished = applyAssistantStreamEvent(live, {
      sequence: 5,
      type: 'turn.completed',
      conversationId,
      parts: [
        { type: 'text', text: 'No outstanding invoices.' },
        { type: 'link', href: '/invoices', label: 'Invoices' },
      ],
    });
    expect(finished.preview).toBe('');
    expect(finished.status).toBeUndefined();
    expect(finished.parts.map((part) => part.type)).toEqual(['text', 'link']);
  });
});
