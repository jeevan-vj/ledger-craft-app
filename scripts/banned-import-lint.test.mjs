import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const { ESLint } = require('eslint');

const webSource = fs.readFileSync(path.join(root, 'scripts/fixtures/banned-web-import.ts'), 'utf8');
const mobileSource = fs.readFileSync(path.join(root, 'scripts/fixtures/banned-mobile-import.ts'), 'utf8');

function restricted(results) {
  return results.flatMap((result) => result.messages.filter((message) => message.ruleId === 'no-restricted-imports'));
}

test('a new web file cannot import the in-memory API tombstone', async () => {
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintText(webSource, {
    filePath: path.join(root, 'src/features/example/newApi.ts'),
  });
  const hits = restricted(results);
  assert.ok(hits.length >= 1, `expected no-restricted-imports, got ${JSON.stringify(results[0]?.messages)}`);
});

test('an existing web importer stays allowed', async () => {
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintText(webSource, {
    filePath: path.join(root, 'src/services/supabaseService.ts'),
  });
  assert.deepEqual(restricted(results), []);
});

test('a new mobile file cannot import a tombstone service', async () => {
  const mobileRequire = createRequire(path.join(root, 'mobile/package.json'));
  const { ESLint: MobileESLint } = mobileRequire('eslint');
  const eslint = new MobileESLint({
    cwd: path.join(root, 'mobile'),
    overrideConfigFile: path.join(root, 'mobile/eslint.config.js'),
  });
  const results = await eslint.lintText(mobileSource, {
    filePath: path.join(root, 'mobile/src/features/example/newScreen.ts'),
  });
  const hits = restricted(results);
  assert.ok(hits.length >= 1, `expected no-restricted-imports, got ${JSON.stringify(results[0]?.messages)}`);
});

test('an existing mobile importer stays allowed', async () => {
  const mobileRequire = createRequire(path.join(root, 'mobile/package.json'));
  const { ESLint: MobileESLint } = mobileRequire('eslint');
  const eslint = new MobileESLint({
    cwd: path.join(root, 'mobile'),
    overrideConfigFile: path.join(root, 'mobile/eslint.config.js'),
  });
  const results = await eslint.lintText(mobileSource, {
    filePath: path.join(root, 'mobile/src/screens/invoices/InvoiceListScreen.tsx'),
  });
  assert.deepEqual(restricted(results), []);
});
