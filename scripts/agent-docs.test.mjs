import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

test('the module map only names files that exist', () => {
  const text = read('docs/agent/CODEMAP.md');
  const paths = [...text.matchAll(/`((?:api|src|mobile|packages|\.cursor|docs)\/[^`]+)`/g)].map((match) => match[1]);
  assert.ok(paths.length >= 20);
  const missing = paths.filter((relativePath) => !fs.existsSync(path.join(root, relativePath)));
  assert.deepEqual(missing, []);
});

function repoPaths(text) {
  const found = [];
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const cleaned = match[1].trim().replace(/[),:]+$/g, '');
    if (!cleaned || /\s/.test(cleaned) || cleaned.includes('<') || cleaned.includes('*') || cleaned.includes('://')) continue;
    if (/^(?:api|src|mobile|packages|docs|deploy|functions|scripts|\.cursor|\.github)\//.test(cleaned) || cleaned === 'wrangler.toml') {
      found.push(cleaned);
    }
  }
  return found;
}

test('entry points stay short and keep the mandatory gates', () => {
  const agents = read('AGENTS.md');
  const bootstrap = read('.cursor/skills/ledgercraft-bootstrap/SKILL.md');
  const start = read('.cursor/rules/start.mdc');
  assert.ok(Buffer.byteLength(agents) < 12000, 'AGENTS.md grew past the router budget');
  assert.ok(Buffer.byteLength(bootstrap) < 4000, 'bootstrap grew past the pointer budget');
  assert.ok(Buffer.byteLength(start) < 1200, 'start rule grew past a pointer');
  assert.match(agents, /docs\/agent\/CODEMAP\.md/);
  assert.match(agents, /Issue #114 stays parked/);
  assert.match(bootstrap, /AGENTS\.md/);
  assert.match(start, /AGENTS\.md/);
  assert.match(start, /books-flow-check\.mjs/);
  assert.equal(agents.includes('Second-month'), false);
  assert.equal(fs.existsSync(path.join(root, '.cursor/rules/project-guide.mdc')), false);
  assert.equal(fs.existsSync(path.join(root, '.cursor/rules/invoice-form-guide.mdc')), false);
  assert.match(read('docs/PIPELINE.md'), /at most 2 delta re-review rounds/);
  assert.match(read('docs/PIPELINE.md'), /fails on the first lint or typecheck error/);
  assert.equal(read('.cursor/skills/ledgercraft-invariants/SKILL.md').includes('0036_accounting-period-retained-actor.sql'), false);
  assert.equal(read('.github/CODEOWNERS').includes('There is no quote module'), false);
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /pnpm lint/);
  assert.match(ci, /pnpm test:run/);
  assert.match(ci, /pnpm test:api && pnpm test:contracts && pnpm type-check:api/);
  assert.match(ci, /npm test -- --ci --watchAll=false/);
  assert.doesNotMatch(ci, /ci-baseline-gate/);
});

test('AGENTS, the module map, and the risk list only name files that exist', () => {
  const docs = ['AGENTS.md', 'docs/agent/CODEMAP.md', 'docs/PIPELINE.md'];
  const missing = [];
  for (const doc of docs) {
    for (const relativePath of repoPaths(read(doc))) {
      if (!fs.existsSync(path.join(root, relativePath))) missing.push(`${doc}: ${relativePath}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the efficiency schema keeps proxies separate from usage', () => {
  const schema = JSON.parse(read('docs/agent/efficiency-summary.schema.json'));
  assert.ok(schema.required.includes('proxies'));
  assert.ok(schema.required.includes('usage'));
  assert.equal(schema.properties.proxies.required.includes('tokenEquivalentEstimate'), true);
  assert.equal(schema.properties.usage.required.includes('inputTokens'), true);
  assert.match(read('docs/agent/EFFICIENCY.md'), /not tokens spent/);
});
