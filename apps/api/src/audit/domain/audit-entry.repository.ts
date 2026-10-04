import type { Option } from '../../shared/kernel/result.js';
import type { AuditEntry } from './audit-entry.js';

/**
 * Read side of the audit trail. There is deliberately no write method: entries are appended by the
 * projection only (`AuditEntryAppender`) and are never updated or deleted. No HTTP endpoint exposes it yet.
 */
export interface AuditEntryRepository {
  findByEventId(eventId: string): Promise<Option<AuditEntry>>;
  /** The timeline of one aggregate (a ticket, an escalation), oldest first. */
  listByAggregate(aggregateType: string, aggregateId: string): Promise<AuditEntry[]>;
  /** What an actor did, oldest first. */
  listByActor(actorType: string, actorId: string): Promise<AuditEntry[]>;
}
