import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.NODE_ENV = 'test';
// Never derive this from the production database URL or a developer's .env.
const testDirectory = mkdtempSync(join(tmpdir(), 'ledgercraft-sqlite-test-'));
process.env.DATABASE_URL = pathToFileURL(join(testDirectory, 'ledgercraft_test.sqlite')).href;
process.env.DATABASE_MIGRATE_URL = process.env.DATABASE_URL;
delete process.env.DATABASE_ADMIN_URL;
process.env.BETTER_AUTH_SECRET = 'test-only-better-auth-secret-32ch';
process.env.BETTER_AUTH_URL = 'http://localhost:8080';
process.env.BETTER_AUTH_TRUSTED_ORIGINS = 'http://localhost:8080';

// Unit tests must not depend on a developer's local AI provider settings. A shell that
// sourced api/.env (or exported these) would otherwise switch invoice-import and assistant
// tests to the live Azure providers. Setting them to '' (rather than deleting) also stops a
// later dotenv load from refilling them, because dotenv never overrides an existing key.
// Tests that exercise a provider pass their own env objects or set these inside the test.
for (const name of Object.keys(process.env)) {
  if (name.startsWith('AZURE_FOUNDRY_') || name.startsWith('AZURE_DOC_INTEL_')) process.env[name] = '';
}
for (const name of ['AI_CHAT_PROVIDER', 'AI_DOCUMENT_PROVIDER', 'OPENAI_API_KEY']) process.env[name] = '';
