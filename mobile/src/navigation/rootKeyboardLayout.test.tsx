import React from 'react';
import { act, render } from '@testing-library/react-native';
import { CommonActions, type NavigationContainerRef } from '@react-navigation/native';
import { registerNavigationContainer } from '@/observability/sentry';
import { useStore } from '@/store';
import RootNavigator from './index';
import type { RootStackParamList } from './types';

function mockScreen(label: string) {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: () => createElement(Text, null, label) };
}
jest.mock('./keyboardLayout', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    keyboardLayout: ({ children }: { children: React.ReactNode }) =>
      createElement(View, { testID: 'keyboard-layout', style: { flex: 1 } }, children),
  };
});
jest.mock('./AppNavigator', () => mockScreen('Tabs'));
jest.mock('./AuthNavigator', () => mockScreen('Sign in'));
jest.mock('@/screens/quotes/PublicQuoteScreen', () => mockScreen('Public quote'));
jest.mock('@/screens/imports/ImportReviewScreen', () => mockScreen('Review'));
jest.mock('@/screens/imports/ImportCaptureScreen', () => mockScreen('Capture'));
jest.mock('@/screens/imports/ImportOriginalScreen', () => mockScreen('Original'));
jest.mock('@/screens/invoices/PublicInvoiceScreen', () => mockScreen('Public invoice'));
jest.mock('@/observability/sentry', () => ({ registerNavigationContainer: jest.fn(), setSentryUser: jest.fn() }));

describe('screens outside the tabs', () => {
  const initial = useStore.getState();
  afterEach(() => useStore.setState(initial, true));

  it.each([
    ['PublicQuote', { shareToken: 'token' }, 'Public quote'],
    ['ImportReview', { importId: 'import-1', filename: 'bill.pdf', mimeType: 'application/pdf', localUri: 'file:///bill.pdf' }, 'Review'],
  ] as const)('%s uses the keyboard layout', async (name, params, text) => {
    useStore.setState({
      user: { id: 'u1' }, loading: false, hasCompletedOnboarding: true, onboardingChecked: true,
      initializationError: null, initialize: async () => undefined,
    } as never);
    const view = render(<RootNavigator />);
    await act(async () => {});
    expect(view.queryByTestId('keyboard-layout')).toBeNull();
    const ref = jest.mocked(registerNavigationContainer).mock.lastCall?.[0] as unknown as NavigationContainerRef<RootStackParamList>;
    await act(async () => { ref.dispatch(CommonActions.navigate(name, params)); });
    expect(view.getByTestId('keyboard-layout')).toContainElement(view.getByText(text));
  });
});
