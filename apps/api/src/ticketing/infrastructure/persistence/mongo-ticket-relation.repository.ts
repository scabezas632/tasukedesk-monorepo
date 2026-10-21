import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { TicketRelation } from '../../domain/ticket-relation.js';
import type { TicketRelationRepository } from '../../domain/ticket-relation.repository.js';
import { TICKET_RELATION_PAIR_INDEX_KEY } from './ticket-relation.schema.js';
import type { TicketRelationDoc } from './ticket-relation.schema.js';

const AGGREGATE_TYPE = 'TicketRelation';

const toAggregate = (doc: TicketRelationDoc): TicketRelation =>
  TicketRelation.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    tenantId: TenantId(fromBinary(doc.tenantId)),
    productId: fromBinary(doc.productId),
    a: fromBinary(doc.a),
    b: fromBinary(doc.b),
    relatedBy: { type: doc.relatedBy.type, id: doc.relatedBy.id },
    relatedAt: doc.relatedAt,
  });

/** A duplicate key on the pair index (and no other): the pair is related already. */
const isPairConflict = (error: unknown): boolean => isDuplicateKeyOn(error, ...(Object.keys(TICKET_RELATION_PAIR_INDEX_KEY) as [string, ...string[]]));

/**
 * `ticket_relations` (ADR-0076 §1) behind the tenant chokepoint. A relation is written with its events through the AggregateWriter (ADR-0021); a removal
 * deletes the row and writes its `tickets-unrelated` event in ONE unit of work, so neither exists without the other.
 */
export class MongoTicketRelationRepository implements TicketRelationRepository {
  constructor(
    private readonly relations: TenantScopedCollection<TicketRelationDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async add(relation: TicketRelation): Promise<Result<void, ConcurrencyError>> {
    const s = relation.toSnapshot();
    const document = { _id: toBinary(s.id), productId: toBinary(s.productId), a: toBinary(s.a), b: toBinary(s.b), relatedBy: { ...s.relatedBy }, relatedAt: s.relatedAt };
    try {
      return await this.writer.saveAggregate(this.relations, relation, { aggregateType: AGGREGATE_TYPE, document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows the pair index means "related already".
      if (isPairConflict(error)) return Err(new ConcurrencyError(AGGREGATE_TYPE, s.id));
      throw error;
    }
  }

  async find(ticketId: string, otherTicketId: string): Promise<Option<TicketRelation>> {
    const [a, b] = TicketRelation.pairOf(ticketId, otherTicketId);
    const doc = await this.relations.findOne({ a: toBinary(a), b: toBinary(b) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async exists(ticketId: string, otherTicketId: string): Promise<boolean> {
    return (await this.find(ticketId, otherTicketId)).isSome();
  }

  async relatedOf(ticketId: string): Promise<readonly TicketRelation[]> {
    const id = toBinary(ticketId);
    const docs = await this.relations.find({ $or: [{ a: id }, { b: id }] }, { sort: { relatedAt: -1, _id: -1 } });
    return docs.map(toAggregate);
  }

  async countOf(ticketId: string): Promise<number> {
    const id = toBinary(ticketId);
    return this.relations.countDocuments({ $or: [{ a: id }, { b: id }] });
  }

  async remove(relation: TicketRelation): Promise<boolean> {
    return (await this.removeAllOf([relation])) === 1;
  }

  async removeAllOf(relations: readonly TicketRelation[]): Promise<number> {
    const removed: TicketRelation[] = [];
    const outcome = await this.writer.atomically(async (): Promise<Result<number, never>> => {
      removed.length = 0; // a transaction the driver re-runs starts over
      for (const relation of relations) {
        const { deletedCount } = await this.relations.deleteOne({ _id: toBinary(relation.id) });
        if (deletedCount === 0) continue; // gone already (a concurrent unrelate, or another tenant's): nothing to record
        await this.writer.record(relation.peekEvents());
        removed.push(relation);
      }
      return Ok(removed.length);
    });
    for (const relation of removed) relation.acknowledgeEvents(relation.peekEvents());
    return outcome.unwrapOr(0);
  }
}
