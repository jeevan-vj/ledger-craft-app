import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '@/theme';
import { getAuthProviders } from '@/features/auth/api/authApi';
import LoginScreen from './LoginScreen';

const mockSignIn = jest.fn();
const mockReplace = jest.fn();

jest.mock('@/features/auth/api/authApi', () => ({
  authErrorMessage: (error: { message?: string }) => error.message ?? 'Something went wrong.',
  getAuthProviders: jest.fn(),
  getAppleSignInAvailable: jest.fn(async () => false),
}));

jest.mock('@/store', () => ({
  useAuth: () => ({ signIn: mockSignIn, signInWithGoogle: jest.fn() }),
  useStore: { getState: () => ({ hasCompletedOnboarding: true }) },
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), replace: mockReplace }),
}));

function renderLogin() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <ThemeProvider>
        <LoginScreen />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('mobile sign-in screen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    (getAuthProviders as jest.Mock).mockResolvedValue({ google: false });
  });

  it('shows the EasyBizInvoice brand and never the old LC mark', async () => {
    const view = renderLogin();
    expect(view.getByText('Sign in to EasyBizInvoice')).toBeTruthy();
    expect(view.queryByText('LC')).toBeNull();
    await waitFor(() => expect(getAuthProviders).toHaveBeenCalled());
  });

  it('lets password managers and the keyboard do their job', async () => {
    const view = renderLogin();
    const email = view.getByLabelText('Email address');
    const password = view.getByLabelText('Password');
    expect(email.props.textContentType).toBe('username');
    expect(email.props.autoComplete).toBe('email');
    expect(email.props.autoCorrect).toBe(false);
    expect(email.props.returnKeyType).toBe('next');
    expect(password.props.textContentType).toBe('password');
    expect(password.props.autoComplete).toBe('current-password');
    expect(password.props.returnKeyType).toBe('go');
    await waitFor(() => expect(getAuthProviders).toHaveBeenCalled());
  });

  it('sends a short legacy password to the server instead of blocking it', async () => {
    mockSignIn.mockResolvedValue({ error: null });
    const view = renderLogin();
    fireEvent.changeText(view.getByLabelText('Email address'), 'owner@example.com');
    fireEvent.changeText(view.getByLabelText('Password'), 'abc12');
    expect(view.queryByText('Use at least 8 characters.')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith('owner@example.com', 'abc12'));
  });

  it('explains empty fields inline instead of a generic alert', async () => {
    const view = renderLogin();
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByText('Enter your email address.')).toBeTruthy();
    expect(view.getByText('Enter your password.')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('keeps a failed sign-in message on screen instead of an alert', async () => {
    mockSignIn.mockResolvedValue({ error: { message: 'Invalid email or password' } });
    const view = renderLogin();
    fireEvent.changeText(view.getByLabelText('Email address'), 'owner@example.com');
    fireEvent.changeText(view.getByLabelText('Password'), 'wrong-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByText('Invalid email or password')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
