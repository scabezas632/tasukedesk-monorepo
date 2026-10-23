import type { CannedResponseHistory, CannedResponseHistoryEntry } from '../../canned-responses/application/ports/canned-response.history.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AuditEntryDoc } from './persistence/audit-entry.schema.js';

const CHANGES: Readonly<Record<string, CannedResponseHistoryEntry['change']>> = {
  'canned-responses.canned-response-created': 'CREATED',
  'canned-responses.canned-response-updated': 'UPDATED',
  'canned-responses.canned-response-archived': 'ARCHIVED',
  'canned-responses.canned-response-restored': 'RESTORED',
  'canned-responses.canned-response-deleted': 'DELETED',
};

/**
 * Implements the canned-responses port (ADR-0080 §10 as amended): the history of a quick reply is a read of its audit entries (aggregate `CannedResponse`), newest
 * first: the kind of change, the actor and the instant. The first read of the audit trail that serves a request, so it goes through the tenant chokepoint and an
 * index that leads with the tenant (ADR-0030 §2). The entries hold ids only (ADR-0021), so no title or text can leave; a personal reply has none.
 */
export class AuditCannedResponseHistory implements CannedResponseHistory {
  constructor(private readonly entries: TenantScopedCollection<AuditEntryDoc>) {}

  async entriesOf(cannedResponseId: string): Promise<readonly CannedResponseHistoryEntry[]> {
    const id = canonicalUuid(cannedResponseId);
    if (id === undefined) return []; // BSON UUIDs would throw on it
    const docs = await this.entries.find({ aggregateType: 'CannedResponse', aggregateId: toBinary(id) }, { sort: { occurredAt: -1, _id: -1 } });
    return docs.flatMap((doc) => {
      const change = CHANGES[doc.eventType];
      return change === undefined ? [] : [{ change, actor: { type: doc.actor.type as ActorRef['type'], id: doc.actor.id }, occurredAt: doc.occurredAt }];
    });
  }
}
