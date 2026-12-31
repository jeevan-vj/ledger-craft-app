import fs from 'fs';
import path from 'path';
import React from 'react';
import { Modal, StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { ModernButton } from './ModernButton';

const src = path.resolve(__dirname, '../..');

describe('ModernButton', () => {
  // An Android Modal is a separate window without a gesture-handler root, so a gesture-handler
  // tap never arrives there. The press has to come from React Native itself.
  // Jest's gesture-handler mock forwards fireEvent.press, so also check who owns the touch.
  it('takes its press from React Native inside a Modal', () => {
    const onPress = jest.fn();
    const { getByRole } = render(<Modal visible><ModernButton onPress={onPress}>Cancel</ModernButton></Modal>);
    const button = getByRole('button', { name: 'Cancel' });
    expect(button.props.onResponderRelease).toEqual(expect.any(Function));
    fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([{ disabled: true }, { loading: true }])('ignores a press when %p', (props) => {
    const onPress = jest.fn();
    const { getByRole } = render(<ModernButton onPress={onPress} {...props}>Save</ModernButton>);
    const button = getByRole('button', { name: 'Save' });
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: Boolean(props.loading) });
  });

  it('keeps its fill, shape and caller style', () => {
    const { getByRole } = render(<ModernButton onPress={jest.fn()} fullWidth style={{ marginTop: 7 }}>Save</ModernButton>);
    const style = StyleSheet.flatten(getByRole('button', { name: 'Save' }).props.style);
    expect(style).toMatchObject({ width: '100%', marginTop: 7, overflow: 'hidden' });
    expect(style.backgroundColor).toBeTruthy();
    expect(style.borderRadius).toBeGreaterThan(0);
  });
});

// React Native drops the first tap while the keyboard is open unless the list opts in.
it.each([
  'screens/banking/BankAccountDetailScreen.tsx',
  'screens/banking/BankReconciliationScreen.tsx',
  'screens/settings/SettingsScreen.tsx',
])('%s lets a button work while the keyboard is open', (file) => {
  expect(fs.readFileSync(path.join(src, file), 'utf8')).toContain('keyboardShouldPersistTaps="handled"');
});
