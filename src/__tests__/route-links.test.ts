import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Catches in-app links to pages that do not exist, such as the removed
// /tax-analytics and /tax-tools buttons. Only the first path segment is
// checked, so /invoices/:id links pass when /invoices exists.
const root = join(__dirname, '..');
const routesSource = readFileSync(join(root, 'routes.tsx'), 'utf8');
const nonPageSegments = new Set(['api']);

function firstSegment(path: string): string {
  return path.replace(/^\//, '').split(/[/?#]/)[0];
}

const knownSegments = new Set(
  [...routesSource.matchAll(/path(?::\s*|=)['"]([^'"]+)['"]/g)].map((match) => firstSegment(match[1])),
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const linkPattern = /(?:\bto=|\bhref=|\bnavigate\()\{?\(?['"`](\/[a-z][a-z0-9-]*)/g;

describe('in-app links', () => {
  it('reads the route table', () => {
    expect(knownSegments.has('invoices')).toBe(true);
  });

  it('point only at routes that exist', () => {
    const dead = sourceFiles(root).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(linkPattern)]
        .map((match) => match[1])
        .filter((path) => !knownSegments.has(firstSegment(path)) && !nonPageSegments.has(firstSegment(path)))
        .map((path) => `${relative(root, file)} → ${path}`),
    );
    expect(dead).toEqual([]);
  });
});
