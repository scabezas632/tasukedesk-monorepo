import type { Model } from 'mongoose';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { isPermanentWriteError } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { safeErrorCode } from '../../../shared/infrastructure/safe-error-code.js';
import { readyFor } from '../../../shared/infrastructure/persistence/tenant-models.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { AuditEntryAppender } from '../../application/ports/audit-entry-appender.js';
import type { AuditEntry } from '../../domain/audit-entry.js';
import type { AuditEntryRepository } from '../../domain/audit-entry.repository.js';
import type { ActorSummary } from '../../../shared/kernel/actor-ref.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AuditEntryDoc } from './audit-entry.schema.js';

function toDomain(doc: AuditEntryDoc): AuditEntry {
  return {
    eventId: fromBinary(doc._id),
    eventType: doc.eventType,
    aggregateType: doc.aggregateType,
    aggregateId: fromBinary(doc.aggregateId),
    aggregateVersion: doc.aggregateVersion,
    tenantId: TenantId(fromBinary(doc.tenantId)),
    productId: doc.productId === null ? null : fromBinary(doc.productId),
    actor: doc.actor as ActorSummary, // written from an ActorSummary
    occurredAt: doc.occurredAt,
    correlationId: doc.correlationId,
    facts: doc.facts,
  };
}

/** Appends inside the ambient transaction (the inbox's) and reads without one. There is no update or delete. */
export class MongoAuditEntryRepository implements AuditEntryAppender, AuditEntryRepository {
  constructor(private readonly entries: Model<AuditEntryDoc>) {}

  /**
   * A write the server will reject on every attempt becomes a `PermanentHandlerError`, so the dispatcher fails
   * the event at once instead of retrying a poison event up to its limit. Anything else (network, a concurrent
   * upsert) propagates and is retried.
   */
  async append(entry: AuditEntry): Promise<void> {
    try {
      await this.upsert(entry);
    } catch (error) {
      if (!isPermanentWriteError(error)) throw error;
      throw new PermanentHandlerError('The audit entry was rejected by storage', safeErrorCode(error), { cause: error });
    }
  }

  private async upsert(entry: AuditEntry): Promise<void> {
    await readyFor(this.entries); // the location of the tenant in context (ADR-0030 §2)
    // Keyed by the event id: a replay of an event already stored changes nothing (belt and braces next to the inbox).
    await this.entries.updateOne(
      { _id: toBinary(entry.eventId) },
      {
        $setOnInsert: {
          eventType: entry.eventType,
          aggregateType: entry.aggregateType,
          aggregateId: toBinary(entry.aggregateId),
          aggregateVersion: entry.aggregateVersion,
          tenantId: toBinary(entry.tenantId),
          productId: entry.productId === null ? null : toBinary(entry.productId),
          actor: { type: entry.actor.type, id: entry.actor.id },
          occurredAt: entry.occurredAt,
          correlationId: entry.correlationId,
          facts: entry.facts,
        },
      },
      { upsert: true },
    );
  }

  async findByEventId(eventId: string): Promise<Option<AuditEntry>> {
    await readyFor(this.entries);
    const doc = await this.entries.findById(toBinary(eventId)).lean<AuditEntryDoc>().exec();
    return doc === null ? None : Some(toDomain(doc)); // null becomes Option here and nowhere else
  }

  async listByAggregate(aggregateType: string, aggregateId: string): Promise<AuditEntry[]> {
    await readyFor(this.entries);
    const docs = await this.entries
      .find({ aggregateType, aggregateId: toBinary(aggregateId) })
      .sort({ occurredAt: 1, _id: 1 })
      .lean<AuditEntryDoc[]>()
      .exec();
    return docs.map(toDomain);
  }

  async listByActor(actorType: string, actorId: string): Promise<AuditEntry[]> {
    await readyFor(this.entries);
    const docs = await this.entries
      .find({ 'actor.type': actorType, 'actor.id': actorId })
      .sort({ occurredAt: 1, _id: 1 })
      .lean<AuditEntryDoc[]>()
      .exec();
    return docs.map(toDomain);
  }
}
