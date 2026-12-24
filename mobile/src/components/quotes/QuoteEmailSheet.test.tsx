import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { quotesApi } from '@/features/quotes/api/quotesApi';
import type { Quote } from '@/types/quote';
import { QuoteEmailSheet } from './QuoteEmailSheet';

jest.mock('@/features/quotes/api/quotesApi', () => ({ quotesApi: { send: jest.fn() } }));

const quote = {
  id: 'quote-1', quoteNumber: 'QUO-1', kind: 'quote', status: 'draft',
  customerDetails: { name: 'Buyer', email: 'buyer@example.test' },
} as Quote;

beforeEach(() => jest.clearAllMocks());

it('sends to the saved address and reuses the key when a failed send is retried', async () => {
  jest.mocked(quotesApi.send).mockRejectedValueOnce(new Error('Failed to send quote email')).mockResolvedValueOnce(quote);
  const onSent = jest.fn();
  const view = render(<QuoteEmailSheet quote={quote} onClose={jest.fn()} onSent={onSent} />);
  expect(view.getByLabelText('Send to').props.value).toBe('buyer@example.test');
  fireEvent.changeText(view.getByLabelText('Message'), ' Thanks ');
  fireEvent.press(view.getByText('Send quote'));
  expect(await view.findByText('Failed to send quote email')).toBeTruthy();
  fireEvent.press(view.getByText('Send quote'));
  await waitFor(() => expect(onSent).toHaveBeenCalledWith(['buyer@example.test']));
  const calls = jest.mocked(quotesApi.send).mock.calls;
  expect(calls[0].slice(0, 2)).toEqual(['quote-1', { to: ['buyer@example.test'], message: 'Thanks' }]);
  expect(calls[1][2]).toBe(calls[0][2]);
});

it('rejects an invalid address without calling the server', () => {
  const view = render(<QuoteEmailSheet quote={quote} onClose={jest.fn()} onSent={jest.fn()} />);
  fireEvent.changeText(view.getByLabelText('Send to'), 'nope');
  fireEvent.press(view.getByText('Send quote'));
  expect(view.getByText('nope is not a valid email address.')).toBeTruthy();
  expect(quotesApi.send).not.toHaveBeenCalled();
});
