import type { AuditEntry } from '../../src/audit/domain/audit-entry.js';
import type { AuditEntryAppender } from '../../src/audit/application/ports/audit-entry-appender.js';

/** Append-only fake that, like the Mongo adapter, ignores a second append of the same event id. */
export class InMemoryAuditEntries implements AuditEntryAppender {
  readonly entries: AuditEntry[] = [];
  failWith: Error | undefined;

  append(entry: AuditEntry): Promise<void> {
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    if (!this.entries.some((existing) => existing.eventId === entry.eventId)) this.entries.push(entry);
    return Promise.resolve();
  }
}
