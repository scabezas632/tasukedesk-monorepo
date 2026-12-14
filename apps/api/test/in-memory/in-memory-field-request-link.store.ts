import type { FieldRequestClaims } from '../../src/ticketing/application/field-request-access.js';
import type { FieldRequestLinkEntry, FieldRequestLinkStore } from '../../src/ticketing/infrastructure/links/field-request-link.store.js';

/** Same contract as the Mongo store. Not behind a tenant, as the real one: it is asked before any is known. */
export class InMemoryFieldRequestLinkStore implements FieldRequestLinkStore {
  readonly entries = new Map<string, FieldRequestLinkEntry>();

  record(entry: FieldRequestLinkEntry): Promise<void> {
    this.entries.set(entry.tokenHash, { ...entry });
    return Promise.resolve();
  }

  find(tokenHash: string): Promise<FieldRequestClaims | undefined> {
    const entry = this.entries.get(tokenHash);
    return Promise.resolve(entry === undefined ? undefined : { requestId: entry.requestId, tenantId: entry.tenantId });
  }
}
