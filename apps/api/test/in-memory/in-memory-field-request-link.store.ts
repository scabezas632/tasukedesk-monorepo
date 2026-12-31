import type { FieldRequestLinkEntry, FieldRequestLinkStore } from '../../src/ticketing/infrastructure/links/field-request-link.store.js';

/** Same contract as the Mongo store. Not behind a tenant, as the real one: it is asked before any is known. */
export class InMemoryFieldRequestLinkStore implements FieldRequestLinkStore {
  readonly entries = new Map<string, FieldRequestLinkEntry>();

  record(entry: FieldRequestLinkEntry): Promise<void> {
    this.entries.set(entry.tokenHash, { ...entry });
    return Promise.resolve();
  }

  find(tokenHash: string): Promise<FieldRequestLinkEntry | undefined> {
    const entry = this.entries.get(tokenHash);
    return Promise.resolve(entry === undefined ? undefined : { ...entry });
  }

  forget(requestIds: readonly string[]): Promise<void> {
    for (const [tokenHash, entry] of this.entries) if (requestIds.includes(entry.requestId)) this.entries.delete(tokenHash);
    return Promise.resolve();
  }
}
