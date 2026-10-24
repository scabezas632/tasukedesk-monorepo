import type { SearchIndexCatalog, SearchIndexDefinition, SearchIndexStatus } from '../../src/ticketing/application/ports/search-index-catalog.js';

/**
 * A `SearchIndexCatalog` whose availability and index status (by index name, whatever the definition asked about) a test sets: `ensured` keeps every definition it was asked to ensure, and ensuring an index on
 * a store without search throws, as the Mongo adapter does.
 */
export class FakeSearchIndexCatalog implements SearchIndexCatalog {
  isAvailable = true;
  readonly statuses = new Map<string, SearchIndexStatus>();
  readonly ensured: SearchIndexDefinition[] = [];

  available(): Promise<boolean> {
    return Promise.resolve(this.isAvailable);
  }

  ensure(index: SearchIndexDefinition): Promise<void> {
    if (!this.isAvailable) return Promise.reject(new Error('The store has no Atlas Search'));
    this.ensured.push(index);
    if (!this.statuses.has(index.name)) this.statuses.set(index.name, 'building');
    return Promise.resolve();
  }

  status(index: SearchIndexDefinition): Promise<SearchIndexStatus> {
    return Promise.resolve(this.isAvailable ? (this.statuses.get(index.name) ?? 'missing') : 'missing');
  }
}
