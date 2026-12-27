import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuoteRequestSourcesPanel } from './QuoteRequestSourcesPanel';

const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@/context/StableAuthContext', () => ({ useAuth: () => ({ me: { permissions: auth.permissions } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const webhookPath = '/api/public/quote-requests/ws-1';
const source = { id: 'src-1', name: 'My website', keyHint: 'ab12', lastUsedAt: null, revokedAt: null as string | null, createdAt: '2026-12-01T00:00:00.000Z' };
const key = 'test-only-key-value';
let sources: Array<typeof source>;
const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
  let body: unknown = { webhookPath, sources };
  if (path.endsWith('/revoke')) { sources = [{ ...source, revokedAt: '2026-12-02T00:00:00.000Z' }]; body = sources[0]; }
  else if (init?.method === 'POST') { sources = [source]; body = { webhookPath, key, source }; }
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
});

function mount() {
  render(<QueryClientProvider client={new QueryClient()}><QuoteRequestSourcesPanel /></QueryClientProvider>);
}

beforeEach(() => {
  sources = [];
  auth.permissions = ['settings.read', 'settings.write'];
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('Website request keys', () => {
  it('shows a new key once and forgets it when dismissed', async () => {
    mount();
    expect(await screen.findByLabelText('Webhook address')).toHaveValue(`${window.location.origin}${webhookPath}`);
    fireEvent.change(screen.getByLabelText('Website name'), { target: { value: ' My website ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }));
    expect(await screen.findByLabelText('Key')).toHaveValue(key);
    expect(fetchMock).toHaveBeenCalledWith('/api/quote-request-sources', expect.objectContaining({ body: '{"name":"My website"}' }));
    fireEvent.click(screen.getByRole('button', { name: "I've saved it" }));
    expect(screen.queryByDisplayValue(key)).not.toBeInTheDocument();
    expect(await screen.findByText(/Ends in ab12/)).toBeInTheDocument();
  });

  it('revokes only after confirmation', async () => {
    sources = [source];
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke My website' }));
    expect(fetchMock.mock.calls.some(([path]) => path.endsWith('/revoke'))).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke key' }));
    expect(await screen.findByText('Revoked')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Revoke My website' })).not.toBeInTheDocument());
  });

  it('is read-only without settings.write', async () => {
    auth.permissions = ['settings.read'];
    sources = [source];
    mount();
    expect(await screen.findByText(/Ask an owner or admin/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Revoke/ })).not.toBeInTheDocument();
  });
});
