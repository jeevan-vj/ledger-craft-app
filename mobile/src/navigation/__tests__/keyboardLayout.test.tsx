import React from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { HeaderHeightContext } from '@react-navigation/elements';
import { keyboardLayout as androidKeyboardLayout } from '../keyboardLayout.android';
import { keyboardLayout } from '../keyboardLayout';

const SCREEN_HEIGHT = 700;
const KEYBOARD_TOP = 500;

type Listener = (event: unknown) => void;

describe('Android keyboard layout', () => {
  const originalOS = Platform.OS;
  let listeners: Record<string, Listener>;

  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    listeners = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
      listeners[name] = listener;
      return { remove: jest.fn() };
    }) as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
  });

  async function openKeyboard(headerHeight: number) {
    const view = render(
      <HeaderHeightContext.Provider value={headerHeight}>
        {androidKeyboardLayout({ children: <Text>Form</Text> })}
      </HeaderHeightContext.Provider>,
    );
    await act(async () => {
      fireEvent(view.root, 'layout', {
        persist: () => undefined,
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height: SCREEN_HEIGHT } },
      });
    });
    await act(async () => {
      listeners.keyboardDidShow?.({ duration: 0, easing: 'keyboard', endCoordinates: { screenX: 0, screenY: KEYBOARD_TOP, width: 400, height: 300 } });
    });
    return { paddingBottom: () => StyleSheet.flatten(view.root.props.style).paddingBottom };
  }

  it('shortens a tab screen by the part the keyboard covers, then restores it', async () => {
    const { paddingBottom } = await openKeyboard(0);
    expect(paddingBottom()).toBe(SCREEN_HEIGHT - KEYBOARD_TOP);
    await act(async () => { listeners.keyboardDidHide?.({}); });
    expect(paddingBottom()).toBe(0);
  });

  it('counts the header above screens outside the tabs', async () => {
    const { paddingBottom } = await openKeyboard(80);
    expect(paddingBottom()).toBe(SCREEN_HEIGHT + 80 - KEYBOARD_TOP);
  });

  it('adds nothing on iOS and web, where screens handle the keyboard themselves', () => {
    const view = render(<>{keyboardLayout({ children: <Text>Form</Text> })}</>);
    expect(view.UNSAFE_queryByType(KeyboardAvoidingView)).toBeNull();
    expect(view.getByText('Form')).toBeTruthy();
  });
});
