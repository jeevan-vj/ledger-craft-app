import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { DashedSetupCard } from './DashedSetupCard';

describe('DashedSetupCard', () => {
  it('is a button only when it opens something', () => {
    const passive = render(<DashedSetupCard title="All done" description="Nothing to do." />);
    expect(passive.queryByRole('button')).toBeNull();
    passive.unmount();

    const onPress = jest.fn();
    const active = render(<DashedSetupCard title="Set up" description="Add an account." onPress={onPress} />);
    fireEvent.press(active.getByRole('button', { name: 'Set up. Add an account.' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
