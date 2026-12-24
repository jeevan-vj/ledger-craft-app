import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { durableFileStorage, durableObjectStore } from './storage';

// The generated bundle imports .sql files, which only Wrangler can load.
vi.mock('../../../deploy/api/migrations.generated', () => ({ migrations: [] }));

/** Durable Objects reject LIKE patterns over 50 bytes. Node's SQLite does not, so enforce it here. */
function durableStorage(): DurableObjectStorage {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE _objects (key TEXT PRIMARY KEY, content_type TEXT NOT NULL, bytes BLOB NOT NULL)');
  const exec = (sql: string, ...params: Array<string | Uint8Array>) => {
    if (/\bLIKE\b/i.test(sql) && params.some((value) => typeof value === 'string' && Buffer.byteLength(value) > 50)) {
      throw new Error('LIKE or GLOB pattern too complex');
    }
    const rows = db.prepare(sql).all(...params);
    return { toArray: () => rows };
  };
  return { sql: { exec } } as unknown as DurableObjectStorage;
}

describe.each([['file', durableFileStorage], ['object', durableObjectStore]] as const)('Durable %s storage', (_name, create) => {
  it('deletes only the keys under a long prefix', async () => {
    const storage = create(durableStorage());
    const organisation = crypto.randomUUID();
    const prefix = `${organisation}/quote-email/${crypto.randomUUID()}/`;
    const other = `${organisation}/quote-email/${crypto.randomUUID()}/a.pdf`;
    for (const key of [`${prefix}a.pdf`, other]) await storage.put({ key, contentType: 'application/pdf', bytes: new Uint8Array([1]) });
    await storage.purgePrefix!(prefix);
    expect(await storage.get(`${prefix}a.pdf`)).toBeUndefined();
    expect(await storage.get(other)).toBeDefined();
  });
});
