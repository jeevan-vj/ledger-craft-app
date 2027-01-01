import React from 'react';
import { KeyboardAvoidingView, Platform, Text } from 'react-native';
import { render } from '@testing-library/react-native';
import { SheetKeyboardView } from './SheetKeyboardView';

describe('SheetKeyboardView', () => {
  const originalOS = Platform.OS;
  afterEach(() => Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS }));

  it.each([['android', true], ['ios', false]] as const)('on %s, keyboard avoidance enabled is %s', (os, enabled) => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
    const view = render(<SheetKeyboardView><Text>Sheet</Text></SheetKeyboardView>);
    const keyboard = view.UNSAFE_getByType(KeyboardAvoidingView);
    expect(keyboard.props.behavior).toBe('padding');
    expect(keyboard.props.enabled).toBe(enabled);
    expect(view.getByText('Sheet')).toBeTruthy();
  });
});
