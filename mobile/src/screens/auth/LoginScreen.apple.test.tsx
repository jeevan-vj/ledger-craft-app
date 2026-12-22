import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '@/theme';
import { getAppleSignInAvailable } from '@/features/auth/api/authApi';
import LoginScreen from './LoginScreen';
import SignupScreen from './SignupScreen';

const mockSignInWithApple = jest.fn();
const mockReplace = jest.fn();

jest.mock('@/features/auth/api/authApi', () => ({
  authErrorMessage: (error: { message?: string }) => error.message ?? 'Something went wrong.',
  getAuthProviders: jest.fn(async () => ({ google: true })),
  getAppleSignInAvailable: jest.fn(),
}));

jest.mock('@/features/onboarding/onboardingStorage', () => ({
  onboardingStorage: { loadAccountDraft: jest.fn(async () => null), saveAccountDraft: jest.fn() },
}));

jest.mock('@/store', () => ({
  useAuth: () => ({ signIn: jest.fn(), signUp: jest.fn(), signInWithGoogle: jest.fn(), signInWithApple: mockSignInWithApple }),
  useStore: { getState: () => ({ hasCompletedOnboarding: false }) },
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), replace: mockReplace, goBack: jest.fn() }),
}));

function renderWithProviders(screen: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <ThemeProvider>{screen}</ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('Sign in with Apple button', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  it('is hidden when the device or server does not support Sign in with Apple', async () => {
    (getAppleSignInAvailable as jest.Mock).mockResolvedValue(false);
    const view = renderWithProviders(<LoginScreen />);
    await waitFor(() => expect(getAppleSignInAvailable).toHaveBeenCalled());
    expect(await view.findByText('Continue with Google')).toBeTruthy();
    expect(view.queryByLabelText('Sign in with Apple')).toBeNull();
  });

  it('signs in, shows an error, ignores a cancelled sheet, and opens onboarding for a new account', async () => {
    (getAppleSignInAvailable as jest.Mock).mockResolvedValue(true);
    const view = renderWithProviders(<LoginScreen />);
    const button = await view.findByLabelText('Sign in with Apple');

    mockSignInWithApple.mockResolvedValueOnce({ error: { message: 'Sign in with Apple did not finish. Try again.' } });
    fireEvent.press(button);
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Sign in with Apple', 'Sign in with Apple did not finish. Try again.'));

    mockSignInWithApple.mockResolvedValueOnce({ error: null, cancelled: true });
    fireEvent.press(view.getByLabelText('Sign in with Apple'));
    await waitFor(() => expect(mockSignInWithApple).toHaveBeenCalledTimes(2));
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();

    mockSignInWithApple.mockResolvedValueOnce({ error: null });
    fireEvent.press(view.getByLabelText('Sign in with Apple'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('Onboarding'));
  });

  it('offers Sign up with Apple on the first sign-up step', async () => {
    (getAppleSignInAvailable as jest.Mock).mockResolvedValue(true);
    mockSignInWithApple.mockResolvedValueOnce({ error: null });
    const view = renderWithProviders(<SignupScreen />);
    fireEvent.press(await view.findByLabelText('Sign up with Apple'));
    await waitFor(() => expect(mockSignInWithApple).toHaveBeenCalledTimes(1));
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
