import { createStore } from 'zustand/vanilla';
import { appQueryClient } from '@/lib/queryClient';
import { createAuthSlice, type AuthSlice } from './authSlice';
import { businessProfileApi } from '@/features/business-profile/api/businessProfileApi';
import { captureGoogleSignInFailure } from '@/observability/sentry';

jest.mock('@/observability/sentry', () => ({
  captureGoogleSignInFailure: jest.fn(),
}));

jest.mock('@/features/auth/api/authApi', () => {
  class GoogleSignInError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.name = 'GoogleSignInError';
      this.code = code;
    }
  }
  return {
    AuthApiError: class AuthApiError extends Error {},
    GoogleSignInError,
    getMe: jest.fn(),
    settleGoogleReturn: jest.fn(async () => false),
    signInEmail: jest.fn(),
    signInWithGoogle: jest.fn(),
    signOutSession: jest.fn().mockResolvedValue(undefined),
    signUpEmail: jest.fn(),
  };
});

jest.mock('@/features/business-profile/api/businessProfileApi', () => ({
  businessProfileApi: { get: jest.fn() },
}));

describe('auth session cache isolation', () => {
  it.each(['signIn', 'signUp'] as const)('keeps the mounted auth form during a failed %s attempt', async (method) => {
    const authApi = jest.requireMock('@/features/auth/api/authApi');
    authApi[method === 'signIn' ? 'signInEmail' : 'signUpEmail']
      .mockRejectedValueOnce(new Error('Check your connection and try again.'));
    const store = createStore<AuthSlice>()(createAuthSlice);
    store.setState({ loading: false, onboardingChecked: true });
    const loadingStates: boolean[] = [];
    const unsubscribe = store.subscribe(state => loadingStates.push(state.loading));

    const result = await store.getState()[method]('owner@example.com', 'password123');

    unsubscribe();
    expect(result.error?.message).toBe('Check your connection and try again.');
    // RootNavigator replaces the entire form with its boot screen when this is true.
    expect(loadingStates).not.toContain(true);
    expect(store.getState().user).toBeNull();
  });

  afterEach(() => {
    appQueryClient.clear();
  });

  it('clears organisation-scoped server state during sign out', async () => {
    const store = createStore<AuthSlice>()(createAuthSlice);
    appQueryClient.setQueryData(['purchases', 'bills'], [{ id: 'bill-from-user-a' }]);

    await store.getState().signOut();

    expect(appQueryClient.getQueryData(['purchases', 'bills'])).toBeUndefined();
    expect(store.getState().user).toBeNull();
  });

  it('completes local sign out when the server sign-out request fails', async () => {
    const authApi = jest.requireMock('@/features/auth/api/authApi') as {
      signOutSession: jest.Mock;
    };
    authApi.signOutSession.mockRejectedValueOnce(new Error('Invalid JSON in request body'));
    const store = createStore<AuthSlice>()(createAuthSlice);
    store.setState({ user: { id: 'u1', email: 'a@example.com', user_metadata: {} }, permissions: ['invoices.read'] });
    appQueryClient.setQueryData(['purchases', 'bills'], [{ id: 'bill-from-user-a' }]);

    await expect(store.getState().signOut()).resolves.toBeUndefined();

    expect(store.getState().user).toBeNull();
    expect(store.getState().session).toBeNull();
    expect(store.getState().permissions).toEqual([]);
    expect(appQueryClient.getQueryData(['purchases', 'bills'])).toBeUndefined();
  });

  it('keeps a newly created account in onboarding until a profile exists', async () => {
    const authApi = jest.requireMock('@/features/auth/api/authApi') as {
      signUpEmail: jest.Mock;
      getMe: jest.Mock;
    };
    authApi.signUpEmail.mockResolvedValue(undefined);
    authApi.getMe.mockResolvedValue({
      user: { id: 'u1', email: 'owner@example.com', name: 'Owner' },
      organisation: { id: '11111111-1111-1111-1111-111111111111', name: 'Owner' },
      membership: { role: 'owner' },
    });
    (businessProfileApi.get as jest.Mock).mockResolvedValue(null);
    const store = createStore<AuthSlice>()(createAuthSlice);

    await store.getState().signUp('owner@example.com', 'password123', 'Owner');

    expect(store.getState().hasCompletedOnboarding).toBe(false);
    expect(store.getState().onboardingChecked).toBe(true);
  });

  it('returns a revoked SecureStore session to the signed-out auth state without retrying', async () => {
    const authApi = jest.requireMock('@/features/auth/api/authApi') as { getMe: jest.Mock };
    authApi.getMe.mockClear();
    authApi.getMe.mockResolvedValueOnce(null);
    const store = createStore<AuthSlice>()(createAuthSlice);
    store.setState({
      user: { id: 'stale-user', email: 'stale@example.com', user_metadata: {} },
      session: { user: { id: 'stale-user', email: 'stale@example.com', user_metadata: {} } },
      loading: true,
      onboardingChecked: false,
    });

    await store.getState().initialize();

    expect(authApi.getMe).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({
      user: null,
      session: null,
      loading: false,
      onboardingChecked: true,
      hasCompletedOnboarding: false,
    });
  });

  it('keeps invoice write permission from the session and clears it on sign out', async () => {
    const authApi = jest.requireMock('@/features/auth/api/authApi') as {
      signInEmail: jest.Mock;
      getMe: jest.Mock;
    };
    authApi.signInEmail.mockResolvedValue(undefined);
    authApi.getMe.mockResolvedValue({
      user: { id: 'u1', email: 'reader@example.com', name: 'Reader' },
      organisation: { id: '11111111-1111-1111-1111-111111111111', name: 'Reader' },
      membership: { role: 'read_only' },
      permissions: ['invoices.read', 'customers.read'],
    });
    (businessProfileApi.get as jest.Mock).mockResolvedValue({ id: 'profile-1' });
    const store = createStore<AuthSlice>()(createAuthSlice);

    await store.getState().signIn('reader@example.com', 'password123');

    expect(store.getState().permissions).toEqual(['invoices.read', 'customers.read']);
    expect(store.getState().permissions).not.toContain('invoices.write');

    await store.getState().signOut();

    expect(store.getState().permissions).toEqual([]);
  });

  it('reports a failed Google sign-in and skips a cancellation', async () => {
    const authApi = jest.requireMock('@/features/auth/api/authApi') as {
      signInWithGoogle: jest.Mock;
      GoogleSignInError: new (message: string, code: string) => Error;
    };
    const report = captureGoogleSignInFailure as jest.Mock;
    report.mockClear();
    authApi.signInWithGoogle.mockRejectedValueOnce(Object.assign(new Error('Google sign-in did not finish. Try again.'), {
      name: 'AuthApiError',
      status: 401,
      code: 'GOOGLE_SIGN_IN_EXPIRED',
      requestId: 'req_replay',
    }));
    const store = createStore<AuthSlice>()(createAuthSlice);

    const failed = await store.getState().signInWithGoogle();

    expect(failed.error?.message).toBe('Google sign-in did not finish. Try again.');
    expect(failed.cancelled).toBeUndefined();
    expect(report).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(report.mock.calls)).not.toContain('one-time-code');
    expect(JSON.stringify(report.mock.calls)).not.toContain('verifier-secret');

    report.mockClear();
    authApi.signInWithGoogle.mockRejectedValueOnce(new authApi.GoogleSignInError('Google sign-in was cancelled.', 'cancelled'));
    const cancelled = await store.getState().signInWithGoogle();
    expect(cancelled).toEqual({ error: null, cancelled: true });
    expect(report).not.toHaveBeenCalled();
  });
});

it('offers initialization retry for a transient account-service outage without pretending the session was revoked',async()=>{
 const authApi=jest.requireMock('@/features/auth/api/authApi') as {getMe:jest.Mock};
 authApi.getMe.mockRejectedValueOnce(new Error('Temporary API outage')).mockResolvedValueOnce({user:{id:'retry-owner',email:'retry@example.test',name:'Owner'},permissions:['invoices.read']});
 (businessProfileApi.get as jest.Mock).mockResolvedValue({id:'company'});
 const store=createStore<AuthSlice>()(createAuthSlice);
 await store.getState().initialize();
 expect(store.getState()).toMatchObject({loading:false,onboardingChecked:false,initializationError:true});
 await store.getState().initialize();
 expect(store.getState()).toMatchObject({loading:false,onboardingChecked:true,initializationError:false,user:{id:'retry-owner'},hasCompletedOnboarding:true});
});
