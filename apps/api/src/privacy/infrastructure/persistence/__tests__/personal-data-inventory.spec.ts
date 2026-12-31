import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIRECTORY_COLLECTIONS } from '../../../../shared/infrastructure/directory/directory.schema.js';
import { ERASING_CONTEXTS } from '../../../application/ports/personal-data-holder.js';
import { PERSONAL_DATA_INVENTORY } from '../personal-data-inventory.js';

const SRC = join(import.meta.dirname, '..', '..', '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** Every way the sources name a collection: its constant, a literal in a schema, in a model or in a call to the driver, and the bucket of a file store. */
const NAMES = [
  /COLLECTION(?:_NAME)?(?:: [^=\n]+)? = ['"`]([\w.-]+)['"`]/g,
  /\bcollection: ['"`]([\w.-]+)['"`]/g,
  /\.collection(?:<[^(]*>)?\(\s*['"`]([\w.-]+)['"`]/g,
  /\.model(?:<[^(]*>)?\([^()]*,\s*\w+,\s*['"`]([\w.-]+)['"`]/g,
  /_BUCKET(?:: [^=\n]+)? = ['"`]([\w.-]+)['"`]/g,
];

/** Files and technical state, written through the driver: no schema says their fields, so what they keep was read by hand. */
const WITHOUT_SCHEMA = ['agent_avatars', 'article_images', 'attachment_contents', 'attachment_store_copies', 'doctor_probes', 'migration_lock', 'migrations', 'slack_connection_lease', 'widget_logos'];

/** The collections of the API, each with the sources that name it. */
function collectionsInSources(): Map<string, string[]> {
  const found = new Map<string, string[]>(Object.values(DIRECTORY_COLLECTIONS).map((name) => [name, []]));
  for (const file of sourceFiles(SRC)) {
    const source = readFileSync(file, 'utf8');
    for (const pattern of NAMES) for (const [, name] of source.matchAll(pattern)) found.set(name!, [...(found.get(name!) ?? []), source]);
  }
  return found;
}

/** Their `pii` is the name of a file that an agent uploaded for the whole team: nothing of a customer reaches them. */
const FILES_OF_THE_TEAM = ['canned_response_attachments', 'product_signature_attachments'];

const directoryNames: ReadonlySet<string> = new Set(Object.values(DIRECTORY_COLLECTIONS));
const directorySource = readFileSync(join(SRC, 'shared', 'infrastructure', 'directory', 'directory.schema.ts'), 'utf8');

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

  /** The sources of a collection that define its fields. The ones of the directory name theirs with a shared constant, so they are read from its file. */
  const schemaOf = (name: string): string => {
    const named = collections.get(name)!.filter((source) => source.includes('new Schema'));
    return (named.length > 0 || !directoryNames.has(name) ? named : [directorySource]).join('\n');
  };

  it('reads the fields of every collection, except the few that have no schema', () => {
    expect([...collections.keys()].filter((name) => schemaOf(name) === '').sort()).toEqual(WITHOUT_SCHEMA);
  });

  it('names who erases, or lets expire, every collection whose schema has personal fields or points to a contact', () => {
    const personal = declared.filter(([name]) => /^\s*(?:pii|contactId): /m.test(schemaOf(name)));
    expect(personal.length).toBeGreaterThan(10);
    const answered = ([, entry]: (typeof declared)[number]): boolean => ('erasedBy' in entry && entry.erasedBy !== undefined) || ('kept' in entry && entry.kept === 'EXPIRES');
    expect(personal.filter((entry) => !answered(entry)).map(([name]) => name).sort()).toEqual(FILES_OF_THE_TEAM);
  });

  it('has somebody registered to erase in every context it names, and nobody else', () => {
    const registered = sourceFiles(SRC).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/personalDataHolderRegistration\(\s*'(\w+)'/g)].map(([, context]) => context!));
    const named = declared.flatMap(([, entry]) => ('erasedBy' in entry && entry.erasedBy !== undefined && !['EXPIRY', 'CLOSING'].includes(entry.erasedBy) ? [entry.erasedBy] : []));
    expect(registered.sort()).toEqual([...ERASING_CONTEXTS].sort());
    expect([...new Set(named)].sort()).toEqual([...ERASING_CONTEXTS].sort());
  });

  it('leaves a customer\'s data to expire only where it expires', () => {
    expect(declared.filter(([, entry]) => entry.holds === 'CUSTOMER' && entry.erasedBy === 'EXPIRY' && entry.kept !== 'EXPIRES')).toEqual([]);
  });

  it('says that a collection expires only when MongoDB deletes from it', () => {
    const expiring = declared.filter(([, entry]) => entry.holds !== 'NOTHING' && entry.kept === 'EXPIRES').map(([name]) => name);
    expect(expiring.filter((name) => collections.get(name)!.length > 0 && !collections.get(name)!.some((source) => source.includes('expireAfterSeconds') || source.includes('expires:')))).toEqual([]);
  });
});
