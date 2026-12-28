import { describe, expect, it } from 'vitest';
import { ownersCustomer } from './assistant.customer';

const chen = { id: 'chen', name: 'Sarah Chen' };
const jones = { id: 'jones', name: 'Sarah Jones' };
const mike = { id: 'mike', name: 'Mike Ross' };
const all = [chen, jones, mike];
const say = (message: string, more: { earlier?: string[]; pickedId?: string; draftId?: string } = {}) => ({ message, earlier: [], ...more });

describe('the customer on an assistant invoice', () => {
  it('keeps the tapped customer when the model guesses the other one', () => {
    expect(ownersCustomer(chen, all, say('make it 4 hours', { earlier: ['bill sarah for 3 hours'], pickedId: 'jones' }))).toEqual({ customer: jones });
    expect(ownersCustomer(undefined, all, say('make it 4 hours', { pickedId: 'jones' }))).toEqual({ customer: jones });
    expect(ownersCustomer(chen, all, say('make sarah 4 hours', { pickedId: 'jones' }))).toEqual({ customer: jones });
  });

  it('follows a clearly named change of customer', () => {
    expect(ownersCustomer(chen, all, say('no, Chen please', { pickedId: 'jones' }))).toEqual({ customer: chen });
    expect(ownersCustomer(mike, all, say("make it Mike's", { draftId: 'jones' }))).toEqual({ customer: mike });
  });

  it('asks when the owner has not said which one', () => {
    expect(ownersCustomer(chen, all, say('bill sarah for 3 hours'))).toEqual({ ask: [chen, jones] });
    expect(ownersCustomer(chen, all, say('make it 4 hours', { earlier: ['bill sarah for 3 hours'] }))).toEqual({ ask: [chen, jones] });
    const twin = { id: 'chen-2', name: 'Sarah Chen' };
    expect(ownersCustomer(chen, [chen, twin], say('bill Sarah Chen'))).toEqual({ ask: [chen, twin] });
  });

  it('accepts a full name, a unique first name, and the customer already on the draft', () => {
    expect(ownersCustomer(jones, all, say('bill sarah jones'))).toEqual({ customer: jones });
    expect(ownersCustomer(mike, all, say('bill mike'))).toEqual({ customer: mike });
    expect(ownersCustomer(chen, all, say('make it 4 hours', { draftId: 'jones' }))).toEqual({ customer: jones });
  });
});
