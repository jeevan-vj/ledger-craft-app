import React from 'react';
import { render } from '@testing-library/react-native';
import { FormInput } from './FormInput';

describe('FormInput email fields', () => {
  it('stops iOS autocorrect rewriting an email address', () => {
    const { getByPlaceholderText } = render(
      <FormInput label="Email" value="" onChangeText={jest.fn()} placeholder="contact@yourbusiness.com" keyboardType="email-address" />,
    );
    expect(getByPlaceholderText('contact@yourbusiness.com')).toHaveProp('autoCorrect', false);
  });
});
