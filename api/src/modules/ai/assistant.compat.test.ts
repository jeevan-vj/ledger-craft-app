import { describe, expect, it } from 'vitest';
import { clientPartsFromQuery, withPartsForClient } from './assistant.compat';

const offer = { type: 'new_customer' as const, name: 'Mike Ross' };

describe('assistant parts for older clients', () => {
  it('keeps new_customer only for a client that lists it', () => {
    expect(clientPartsFromQuery('new_customer')).toEqual({ newCustomer: true });
    expect(clientPartsFromQuery('foo, new_customer')).toEqual({ newCustomer: true });
    expect(clientPartsFromQuery(undefined)).toEqual({ newCustomer: false });
  });

  it('rewrites parts on stream events and turn statuses, and leaves other bodies alone', () => {
    const old = clientPartsFromQuery(undefined);
    const event = withPartsForClient({ sequence: 2, type: 'tool.result', parts: [offer] }, old);
    expect(event.parts).toEqual([{ type: 'text', text: "Mike Ross isn't a customer yet. Add them under Customers, then ask again." }]);
    expect(withPartsForClient({ sequence: 3, type: 'text.delta', text: 'Hi' }, old)).toEqual({ sequence: 3, type: 'text.delta', text: 'Hi' });
    expect(withPartsForClient({ parts: [offer] }, clientPartsFromQuery('new_customer')).parts).toEqual([offer]);
  });
});
