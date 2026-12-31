import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIRECTORY_COLLECTIONS } from '../../../../shared/infrastructure/directory/directory.schema.js';
import { PERSONAL_DATA_INVENTORY } from '../personal-data-inventory.js';

const SRC = join(import.meta.dirname, '..', '..', '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** Every way the sources name a collection: its constant, a literal in a schema or in a call to the driver, and the bucket of a file store. */
const NAMES = [/COLLECTION(?:_NAME)? = '([a-zA-Z_]+)'/g, /\bcollection: '([a-zA-Z_]+)'/g, /\.collection(?:<[^(]*>)?\('([a-zA-Z_]+)'\)/g, /_BUCKET = '([a-zA-Z_]+)'/g];

/** The collections of the API, each with the sources that name it. */
function collectionsInSources(): Map<string, string[]> {
  const found = new Map<string, string[]>(Object.values(DIRECTORY_COLLECTIONS).map((name) => [name, []]));
  for (const file of sourceFiles(SRC)) {
    const source = readFileSync(file, 'utf8');
    for (const pattern of NAMES) for (const [, name] of source.matchAll(pattern)) found.set(name!, [...(found.get(name!) ?? []), source]);
  }
  return found;
}

/** ADR-0191 §4: nobody adds a collection without saying what it keeps about people, so an erasure never misses one in silence. */
describe('the inventory of personal data', () => {
  const collections = collectionsInSources();
  const declared = Object.entries(PERSONAL_DATA_INVENTORY);

  it('declares every collection of the API', () => {
    expect(collections.size).toBeGreaterThan(100); // the scan really read the sources: an empty one would pass everything
    expect([...collections.keys()].filter((name) => !(name in PERSONAL_DATA_INVENTORY)).sort()).toEqual([]);
  });

  it('declares no collection that is gone', () => {
    expect(declared.map(([name]) => name).filter((name) => !collections.has(name))).toEqual([]);
  });

  it('says what it keeps wherever it is not nothing', () => {
    expect(declared.filter(([, entry]) => entry.holds !== 'NOTHING' && entry.what.trim().length < 10)).toEqual([]);
  });

  it('never calls nothing a collection whose schema has personal fields or points to a contact', () => {
    const schemaOf = (name: string): string => collections.get(name)!.filter((source) => source.includes('new Schema')).join('\n');
    expect(declared.filter(([name, entry]) => entry.holds === 'NOTHING' && /^\s*(?:pii|contactId): /m.test(schemaOf(name))).map(([name]) => name)).toEqual([]);
  });

  it('leaves a customer\'s data to expire only where it expires', () => {
    expect(declared.filter(([, entry]) => entry.holds === 'CUSTOMER' && entry.erasedBy === 'EXPIRY' && entry.kept !== 'EXPIRES')).toEqual([]);
  });

  it('says that a collection expires only when MongoDB deletes from it', () => {
    const expiring = declared.filter(([, entry]) => entry.holds !== 'NOTHING' && entry.kept === 'EXPIRES').map(([name]) => name);
    expect(expiring.filter((name) => collections.get(name)!.length > 0 && !collections.get(name)!.some((source) => source.includes('expireAfterSeconds') || source.includes('expires:')))).toEqual([]);
  });
});
