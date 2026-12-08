import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASSISTANT_TEXT_COALESCE_MS, createTextCoalescer } from './assistant.stream';

describe('assistant text coalescing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('joins text that arrives inside the 50ms window and splits text that arrives later', async () => {
    vi.useFakeTimers();
    const chunks: string[] = [];
    const coalescer = createTextCoalescer((text) => { chunks.push(text); });
    expect(ASSISTANT_TEXT_COALESCE_MS).toBe(50);
    coalescer.push('Hel');
    coalescer.push('lo');
    await vi.advanceTimersByTimeAsync(49);
    expect(chunks).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(chunks).toEqual(['Hello']);
    coalescer.push(' there');
    await vi.advanceTimersByTimeAsync(50);
    expect(chunks).toEqual(['Hello', ' there']);
  });

  it('flushes a pending window immediately when the turn ends', async () => {
    vi.useFakeTimers();
    const chunks: string[] = [];
    const coalescer = createTextCoalescer((text) => { chunks.push(text); });
    coalescer.push('Checking');
    coalescer.push(' the books');
    await coalescer.flush();
    expect(chunks).toEqual(['Checking the books']);
    await vi.advanceTimersByTimeAsync(50);
    expect(chunks).toEqual(['Checking the books']);
  });
});
