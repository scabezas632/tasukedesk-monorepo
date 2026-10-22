import type { CannedResponseHistory, CannedResponseHistoryEntry } from '../../canned-responses/application/ports/canned-response.history.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AuditEntryRepository } from '../domain/audit-entry.repository.js';

const CHANGES: Readonly<Record<string, CannedResponseHistoryEntry['change']>> = {
  'canned-responses.canned-response-created': 'CREATED',
  'canned-responses.canned-response-updated': 'UPDATED',
  'canned-responses.canned-response-archived': 'ARCHIVED',
  'canned-responses.canned-response-restored': 'RESTORED',
  'canned-responses.canned-response-deleted': 'DELETED',
};

/**
 * Implements the canned-responses port (ADR-0078 §10 as amended): the history of a quick reply is a read of its audit entries (aggregate `CannedResponse`), newest
 * first: the kind of change, the actor and the instant. The entries hold ids only (ADR-0021), so no title or text can leave. A personal reply has none: the
 * projection skips its events.
 */
export class AuditCannedResponseHistory implements CannedResponseHistory {
  constructor(private readonly entries: Pick<AuditEntryRepository, 'listByAggregate'>) {}

  async entriesOf(cannedResponseId: string): Promise<readonly CannedResponseHistoryEntry[]> {
    const id = canonicalUuid(cannedResponseId);
    if (id === undefined) return []; // BSON UUIDs would throw on it
    const rows = await this.entries.listByAggregate('CannedResponse', id);
    return rows
      .flatMap((row) => {
        const change = CHANGES[row.eventType];
        return change === undefined ? [] : [{ change, actor: row.actor, occurredAt: row.occurredAt }];
      })
      .reverse();
  }
}
