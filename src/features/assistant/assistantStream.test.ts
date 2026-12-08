import { describe, expect, it } from 'vitest';
import { applyAssistantStreamEvent, takeAssistantSseEvents } from './assistantStream';

const conversationId = '33333333-3333-4333-8333-333333333333';

function frame(event: Record<string, unknown>): string {
  return `id: ${String(event.sequence)}\nevent: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
}

describe('assistant event stream parser', () => {
  it('keeps a split fixture chunk until the event is complete', () => {
    const seen: string[] = [];
    const first = frame({ sequence: 1, type: 'turn.started', conversationId });
    const second = frame({ sequence: 2, type: 'tool.started', name: 'list_outstanding' });
    const splitAt = first.length + 18;
    const opening = `${first}${second}`.slice(0, splitAt);
    const rest = `${first}${second}`.slice(splitAt);
    const partial = takeAssistantSseEvents(opening, (event) => seen.push(event.type), false);
    expect(seen).toEqual(['turn.started']);
    expect(partial.rest.length).toBeGreaterThan(0);
    const done = takeAssistantSseEvents(`${partial.rest}${rest}`, (event) => seen.push(event.type), true);
    expect(seen).toEqual(['turn.started', 'tool.started']);
    expect(done.rest).toBe('');
    expect(JSON.stringify(done)).not.toContain('arguments');
  });

  it('replaces the preview with the final parts', () => {
    const started = applyAssistantStreamEvent(
      { parts: [], preview: '' },
      { sequence: 2, type: 'tool.started', name: 'search_customers' },
    );
    const preview = applyAssistantStreamEvent(started, { sequence: 3, type: 'text.delta', text: 'Checking' });
    expect(preview).toMatchObject({ status: 'Using search_customers', preview: 'Checking' });
    const finished = applyAssistantStreamEvent(preview, {
      sequence: 4,
      type: 'turn.completed',
      conversationId,
      parts: [{ type: 'text', text: 'No outstanding invoices.' }],
    });
    expect(finished.preview).toBe('');
    expect(finished.status).toBeUndefined();
    expect(finished.parts).toEqual([{ type: 'text', text: 'No outstanding invoices.' }]);
  });
});
