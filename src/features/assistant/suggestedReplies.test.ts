import { describe, expect, it } from 'vitest';
import { suggestedRepliesOf } from './suggestedReplies';

describe('suggested replies of a turn', () => {
  it('reads the last suggested_replies part and ignores everything else', () => {
    const first = { type: 'suggested_replies' as const, replies: [{ label: 'Business summary', message: 'Give me a business summary' }] };
    const last = { type: 'suggested_replies' as const, replies: [{ label: 'Set price…', message: 'At $', mode: 'prefill' as const }] };
    expect(suggestedRepliesOf([{ type: 'text', text: 'Hi' }, first, last])).toEqual(last.replies);
    expect(suggestedRepliesOf([{ type: 'text', text: 'Hi' }])).toEqual([]);
  });
});
