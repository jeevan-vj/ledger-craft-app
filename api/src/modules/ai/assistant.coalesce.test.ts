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

  it('stops after an emit fails and reports that error', async () => {
    let calls = 0;
    const coalescer = createTextCoalescer(async () => {
      calls += 1;
      throw new Error('client gone');
    });
    coalescer.push('Hello');
    await expect(coalescer.flush()).rejects.toThrow('client gone');
    coalescer.push('more');
    await expect(coalescer.flush()).rejects.toThrow('client gone');
    expect(calls).toBe(1);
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
