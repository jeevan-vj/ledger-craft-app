import { afterEach, expect, it, vi } from 'vitest';
import { storageApiEnabled } from './objectsApi';

afterEach(() => vi.unstubAllEnvs());

it('uses the Hono object API unless VITE_STORAGE_API is false', () => {
  vi.stubEnv('VITE_STORAGE_API', undefined);
  expect(storageApiEnabled()).toBe(true);
  vi.stubEnv('VITE_STORAGE_API', 'true');
  expect(storageApiEnabled()).toBe(true);
  vi.stubEnv('VITE_STORAGE_API', 'false');
  expect(storageApiEnabled()).toBe(false);
});
