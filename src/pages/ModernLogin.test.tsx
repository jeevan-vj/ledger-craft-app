import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/context/ThemeContext';
import ModernLogin from './ModernLogin';

const signIn = vi.fn();
const toast = vi.fn();
const getAuthProviders = vi.fn();

vi.mock('@/features/auth/api/authApi', () => ({
  getAuthProviders: () => getAuthProviders(),
  startGoogleSignIn: vi.fn(),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/context/StableAuthContext', () => ({
  useAuth: () => ({ signIn: (...args: unknown[]) => signIn(...args) }),
}));

function renderLogin() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/login']}>
        <ModernLogin />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

describe('sign-in page', () => {
  beforeAll(() => {
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    });
  });

  beforeEach(() => {
    signIn.mockReset();
    toast.mockReset();
    getAuthProviders.mockReset();
    getAuthProviders.mockResolvedValue({ google: false });
  });

  it('keeps Sign in usable before typing so browser autofill can submit', () => {
    renderLogin();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(screen.queryByLabelText(/remember me/i)).toBeNull();
  });

  it('uses the EasyBizInvoice name and no LedgerCraft mark', () => {
    renderLogin();
    expect(screen.getByRole('heading', { name: 'Sign in to EasyBizInvoice' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/LedgerCraft|\bLC\b/);
  });

  it('sends a short legacy password to the server instead of blocking it locally', async () => {
    signIn.mockResolvedValue({ error: null });
    renderLogin();
    await userEvent.type(screen.getByLabelText('Email address'), 'owner@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'abc12');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('owner@example.com', 'abc12'));
  });

  it('explains missing fields beside the fields when submitted empty', async () => {
    renderLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your email address.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(screen.getByLabelText('Email address')).toHaveAttribute('aria-invalid', 'true');
    expect(signIn).not.toHaveBeenCalled();
  });

  it('does not flag the email while it is still being typed', async () => {
    renderLogin();
    await userEvent.type(screen.getByLabelText('Email address'), 'own');
    expect(screen.getByLabelText('Email address')).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText(/valid email/i)).toBeNull();
  });

  it('keeps a failed sign-in message on the page until the next attempt', async () => {
    signIn.mockResolvedValue({ error: { message: 'Invalid email or password' } });
    renderLogin();
    await userEvent.type(screen.getByLabelText('Email address'), 'owner@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
  });

  it('turns the generic 401 copy into a wrong-credentials message', async () => {
    signIn.mockResolvedValue({ error: { message: 'Please sign in again.' } });
    renderLogin();
    await userEvent.type(screen.getByLabelText('Email address'), 'owner@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That email and password don’t match');
  });

  it('offers Google before the email form when it is enabled', async () => {
    getAuthProviders.mockResolvedValue({ google: true });
    renderLogin();
    const google = await screen.findByRole('button', { name: 'Continue with Google' });
    const email = screen.getByLabelText('Email address');
    expect(google.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
