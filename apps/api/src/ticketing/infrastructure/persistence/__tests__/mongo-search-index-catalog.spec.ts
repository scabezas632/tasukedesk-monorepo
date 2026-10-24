import { describe, expect, it } from 'vitest';
import { SearchUnavailableError } from '../../../../shared/infrastructure/persistence/search-unavailable.js';
import type { SearchIndexDefinition } from '../../../application/ports/search-index-catalog.js';
import { MongoSearchIndexCatalog } from '../mongo-search-index-catalog.js';

const INDEX: SearchIndexDefinition = { name: 'tickets_search', definition: { mappings: { dynamic: false, fields: { tenantId: { type: 'uuid' } } } } };
const NO_SEARCH = Object.assign(new Error('Using Atlas Search Database Commands and the $listSearchIndexes aggregation stage requires additional configuration.'), { code: 31082 });

/** A definition with a field of two types, and how Atlas lists it once built (defaults inside the field, the types in another order). */
const NESTED = {
  name: 'tickets_search',
  definition: {
    mappings: {
      dynamic: false,
      fields: {
        tenantId: { type: 'uuid' },
        subject: [
          { type: 'string', analyzer: 'lucene.spanish' },
          { type: 'autocomplete', analyzer: 'lucene.standard', tokenization: 'edgeGram', minGrams: 2, maxGrams: 15, foldDiacritics: true },
        ],
      },
    },
  },
} as const satisfies SearchIndexDefinition;
const NESTED_AS_LISTED = {
  mappings: {
    dynamic: false,
    fields: {
      subject: [
        { type: 'autocomplete', minGrams: 2, maxGrams: 15, foldDiacritics: true, tokenization: 'edgeGram', analyzer: 'lucene.standard' },
        { type: 'string', analyzer: 'lucene.spanish', indexOptions: 'offsets', store: true, norms: 'include' },
      ],
      tenantId: { type: 'uuid' },
    },
  },
};

type Listed = Record<string, unknown>;

/** A driver collection with the three search index commands: `listed` is what `listSearchIndexes` answers (or the error it throws), `calls` what it was asked. */
class FakeCollection {
  readonly calls: Array<[string, ...unknown[]]> = [];
  constructor(private readonly listed: Listed[] | Error) {}

  listSearchIndexes(name?: string): { toArray(): Promise<Listed[]> } {
    this.calls.push(['listSearchIndexes', name]);
    const listed = this.listed;
    return { toArray: () => (listed instanceof Error ? Promise.reject(listed) : Promise.resolve(listed.filter((index) => name === undefined || index.name === name))) };
  }

  createSearchIndex(description: unknown): Promise<string> {
    this.calls.push(['createSearchIndex', description]);
    return this.listed instanceof Error ? Promise.reject(this.listed) : Promise.resolve(INDEX.name);
  }

  updateSearchIndex(name: string, definition: unknown): Promise<void> {
    this.calls.push(['updateSearchIndex', name, definition]);
    return Promise.resolve();
  }
}

const MESSAGES: SearchIndexDefinition = { name: 'messages_search', definition: { mappings: { dynamic: false, fields: { tenantId: { type: 'uuid' } } } } };

/** A catalog whose tickets and messages are the same collection: the cases of one index. */
const catalogOf = (collection: FakeCollection): MongoSearchIndexCatalog => {
  const model = { collection };
  return new MongoSearchIndexCatalog(model, model);
};

/** ADR-0082 §2: the Atlas Search indexes of the tickets and the messages, as index DDL on the collection of the tenant's location. */
describe('MongoSearchIndexCatalog', () => {
  describe('available', () => {
    it('is true when the store lists search indexes, even none', async () => {
      expect(await catalogOf(new FakeCollection([])).available()).toBe(true);
    });

    it('is false when the store has no search', async () => {
      expect(await catalogOf(new FakeCollection(NO_SEARCH)).available()).toBe(false);
    });

    it('lets any other failure of the store through', async () => {
      const down = Object.assign(new Error('connection reset'), { code: 6 });

      await expect(catalogOf(new FakeCollection(down)).available()).rejects.toBe(down);
    });
  });

  describe('status', () => {
    it.each([
      ['READY', true, 'ready'],
      ['BUILDING', false, 'building'],
      ['PENDING', false, 'building'],
      ['BUILDING', true, 'ready'], // a new definition being built while the previous one still answers
      ['STALE', true, 'ready'],
      ['FAILED', false, 'failed'],
      ['DOES_NOT_EXIST', false, 'missing'],
      ['DELETING', false, 'missing'],
    ] as const)('reads %s (queryable: %s) as %s', async (status, queryable, expected) => {
      expect(await catalogOf(new FakeCollection([{ name: INDEX.name, status, queryable, latestDefinition: INDEX.definition }])).status(INDEX)).toBe(expected);
    });

    // ADR-0082 phase C: an index that still answers with a definition older than the declared one is outdated, the same comparison `ensure` updates it by.
    it.each([
      ['READY', true],
      ['STALE', true],
      ['BUILDING', true],
    ] as const)('reads %s (queryable: %s) with a definition that differs from the declared one as outdated', async (status, queryable) => {
      const old = { mappings: { dynamic: false } };

      expect(await catalogOf(new FakeCollection([{ name: INDEX.name, status, queryable, latestDefinition: old }])).status(INDEX)).toBe('outdated');
    });

    it('reads a ready index with the declared definition as ready, whatever the order of its keys', async () => {
      const same = { mappings: { fields: { tenantId: { type: 'uuid' } }, dynamic: false } };

      expect(await catalogOf(new FakeCollection([{ name: INDEX.name, status: 'READY', queryable: true, latestDefinition: same }])).status(INDEX)).toBe('ready');
    });

    // As atlas-local 8.3.13 lists a definition it built: defaults added inside each field (`indexOptions`, `store`, `norms`) and a field's types reordered.
    it('reads an index as Atlas lists it, with the defaults it adds inside each field and its types in another order, as ready', async () => {
      const listed = { name: NESTED.name, status: 'READY', queryable: true, latestDefinition: NESTED_AS_LISTED };

      expect(await catalogOf(new FakeCollection([listed])).status(NESTED)).toBe('ready');
    });

    it('reads an index that still has a field the declaration dropped as outdated', async () => {
      const declared = { name: NESTED.name, definition: { mappings: { dynamic: false, fields: { tenantId: { type: 'uuid' } } } } };
      const listed = { name: NESTED.name, status: 'READY', queryable: true, latestDefinition: NESTED_AS_LISTED };

      expect(await catalogOf(new FakeCollection([listed])).status(declared)).toBe('outdated');
    });

    // C3 review (R3-covers-misses-dropped-options): the comparison goes both ways, so an option the declaration dropped is a difference too.
    it('reads an index whose field still has an option the declaration dropped as outdated', async () => {
      const subject = [{ type: 'string' }, NESTED.definition.mappings.fields.subject[1]];
      const declared = { name: NESTED.name, definition: { mappings: { ...NESTED.definition.mappings, fields: { ...NESTED.definition.mappings.fields, subject } } } };
      const listed = { name: NESTED.name, status: 'READY', queryable: true, latestDefinition: NESTED_AS_LISTED };

      expect(await catalogOf(new FakeCollection([listed])).status(declared)).toBe('outdated');
    });

    it('reads an index with a top-level option the declaration does not have as outdated', async () => {
      const listed = { name: INDEX.name, status: 'READY', queryable: true, latestDefinition: { ...INDEX.definition, analyzer: 'lucene.spanish' } };

      expect(await catalogOf(new FakeCollection([listed])).status(INDEX)).toBe('outdated');
    });

    it('reads an index whose field has an Atlas default key with another value than the default as outdated', async () => {
      const [autocomplete, string] = NESTED_AS_LISTED.mappings.fields.subject;
      const latestDefinition = { mappings: { ...NESTED_AS_LISTED.mappings, fields: { ...NESTED_AS_LISTED.mappings.fields, subject: [autocomplete, { ...string, store: false }] } } };
      const listed = { name: NESTED.name, status: 'READY', queryable: true, latestDefinition };

      expect(await catalogOf(new FakeCollection([listed])).status(NESTED)).toBe('outdated');
    });

    it('reads an index that lacks a declared nested field as outdated', async () => {
      const declared = { name: NESTED.name, definition: { mappings: { ...NESTED.definition.mappings, fields: { ...NESTED.definition.mappings.fields, name: { type: 'token' } } } } };
      const listed = { name: NESTED.name, status: 'READY', queryable: true, latestDefinition: NESTED_AS_LISTED };

      expect(await catalogOf(new FakeCollection([listed])).status(declared)).toBe('outdated');
    });

    it.each([
      ['BUILDING', false, 'building'],
      ['FAILED', false, 'failed'],
    ] as const)('reads %s (queryable: %s) as %s whatever its definition: only an index that answers is outdated', async (status, queryable, expected) => {
      expect(await catalogOf(new FakeCollection([{ name: INDEX.name, status, queryable, latestDefinition: { mappings: { dynamic: true } } }])).status(INDEX)).toBe(expected);
    });

    it('is missing for an index that does not exist', async () => {
      expect(await catalogOf(new FakeCollection([{ name: 'another', status: 'READY', queryable: true }])).status(INDEX)).toBe('missing');
    });

    it('is missing on a store without search, never thrown', async () => {
      expect(await catalogOf(new FakeCollection(NO_SEARCH)).status(INDEX)).toBe('missing');
    });
  });

  describe('ensure', () => {
    it('creates the index when it does not exist', async () => {
      const collection = new FakeCollection([]);

      await catalogOf(collection).ensure(INDEX);

      expect(collection.calls).toContainEqual(['createSearchIndex', { name: INDEX.name, type: 'search', definition: INDEX.definition }]);
      expect(collection.calls.map(([command]) => command)).not.toContain('updateSearchIndex');
    });

    it('updates the definition when it differs', async () => {
      const collection = new FakeCollection([{ name: INDEX.name, status: 'READY', queryable: true, latestDefinition: { mappings: { dynamic: true } } }]);

      await catalogOf(collection).ensure(INDEX);

      expect(collection.calls).toContainEqual(['updateSearchIndex', INDEX.name, INDEX.definition]);
      expect(collection.calls.map(([command]) => command)).not.toContain('createSearchIndex');
    });

    it('leaves an index with the same definition alone, whatever the order of its keys, so nothing is rebuilt', async () => {
      const same = { mappings: { fields: { tenantId: { type: 'uuid' } }, dynamic: false } };
      const collection = new FakeCollection([{ name: INDEX.name, status: 'READY', queryable: true, latestDefinition: same }]);

      await catalogOf(collection).ensure(INDEX);

      expect(collection.calls.map(([command]) => command)).toEqual(['listSearchIndexes']);
    });

    // T4 review: choosing Atlas again must repair an index Atlas could not build, even when its definition did not change (a FAILED build is not retried by Atlas itself).
    it('leaves an index as Atlas lists it alone, with the defaults it adds inside each field, so choosing Atlas again rebuilds nothing', async () => {
      const collection = new FakeCollection([{ name: NESTED.name, status: 'READY', queryable: true, latestDefinition: NESTED_AS_LISTED }]);

      await catalogOf(collection).ensure(NESTED);

      expect(collection.calls.map(([command]) => command)).toEqual(['listSearchIndexes']);
    });

    it('updates an index whose field still has an option the declaration dropped', async () => {
      const subject = [{ type: 'string' }, NESTED.definition.mappings.fields.subject[1]];
      const declared = { name: NESTED.name, definition: { mappings: { ...NESTED.definition.mappings, fields: { ...NESTED.definition.mappings.fields, subject } } } };
      const collection = new FakeCollection([{ name: NESTED.name, status: 'READY', queryable: true, latestDefinition: NESTED_AS_LISTED }]);

      await catalogOf(collection).ensure(declared);

      expect(collection.calls).toContainEqual(['updateSearchIndex', NESTED.name, declared.definition]);
    });

    it('rebuilds a FAILED index whose definition is the same, so choosing Atlas again repairs it', async () => {
      const collection = new FakeCollection([{ name: INDEX.name, status: 'FAILED', queryable: false, latestDefinition: INDEX.definition }]);

      await catalogOf(collection).ensure(INDEX);

      expect(collection.calls).toContainEqual(['updateSearchIndex', INDEX.name, INDEX.definition]);
      expect(collection.calls.map(([command]) => command)).not.toContain('createSearchIndex');
    });

    it('throws SearchUnavailableError on a store without search', async () => {
      await expect(catalogOf(new FakeCollection(NO_SEARCH)).ensure(INDEX)).rejects.toBeInstanceOf(SearchUnavailableError);
    });
  });

  // ADR-0082 §6 phase B: one catalog for both indexes, each on its own collection.
  describe('by index name', () => {
    const both = () => {
      const tickets = new FakeCollection([{ name: INDEX.name, status: 'READY', queryable: true, latestDefinition: INDEX.definition }]);
      const messages = new FakeCollection([{ name: MESSAGES.name, status: 'BUILDING', queryable: false, latestDefinition: MESSAGES.definition }]);
      return { tickets, messages, catalog: new MongoSearchIndexCatalog({ collection: tickets }, { collection: messages }) };
    };

    it('reads the status of each index on its own collection', async () => {
      const { tickets, messages, catalog } = both();

      expect(await catalog.status(INDEX)).toBe('ready');
      expect(await catalog.status(MESSAGES)).toBe('building');
      expect(tickets.calls).toEqual([['listSearchIndexes', INDEX.name]]);
      expect(messages.calls).toEqual([['listSearchIndexes', MESSAGES.name]]);
    });

    it('ensures each index on its own collection only', async () => {
      const { tickets, messages, catalog } = both();
      const changed = { ...MESSAGES, definition: { mappings: { dynamic: true } } };

      await catalog.ensure(changed);

      expect(messages.calls).toContainEqual(['updateSearchIndex', MESSAGES.name, changed.definition]);
      expect(tickets.calls).toEqual([]);
    });

    it('is available only when every collection lists search indexes', async () => {
      const { catalog } = both();
      expect(await catalog.available()).toBe(true);

      const partial = new MongoSearchIndexCatalog({ collection: new FakeCollection([]) }, { collection: new FakeCollection(NO_SEARCH) });
      expect(await partial.available()).toBe(false);
    });

    it('refuses an index it does not know, before reaching any store', async () => {
      const { tickets, messages, catalog } = both();

      await expect(catalog.status({ name: 'another', definition: {} })).rejects.toThrow('another');
      await expect(catalog.ensure({ name: 'another', definition: {} })).rejects.toThrow('another');
      expect([...tickets.calls, ...messages.calls]).toEqual([]);
    });
  });
});
