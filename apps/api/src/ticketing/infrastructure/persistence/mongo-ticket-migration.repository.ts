import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { TICKET_MIGRATION_REFUSAL_REASONS, TicketMigration, TicketMigrationState } from '../../domain/ticket-migration.js';
import type { TicketMigrationRefusalReason, TicketMigrationSnapshot } from '../../domain/ticket-migration.js';
import { TicketMigrationInProgressError } from '../../domain/ticket-migration.errors.js';
import type { TicketMigrationRepository } from '../../domain/ticket-migration.repository.js';
import { TICKET_MIGRATION_RUNNING_INDEX_KEY } from './ticket-migration.schema.js';
import type { TicketMigrationDoc } from './ticket-migration.schema.js';

const AGGREGATE_TYPE = 'TicketMigration';

/** A document the writer never produces (a bad write, a manual edit): a fault the request or task fails on, never a pass made up from defaults. */
const corrupt = (doc: TicketMigrationDoc, what: string): Error => new Error(`The stored ticket migration ${fromBinary(doc._id)} is corrupt: ${what}`);

function stateOf(doc: TicketMigrationDoc): TicketMigrationSnapshot['state'] {
  if (!(Object.values(TicketMigrationState) as string[]).includes(doc.state)) throw corrupt(doc, 'a state the model does not have');
  return doc.state;
}

function reasonOf(doc: TicketMigrationDoc, reason: string): TicketMigrationRefusalReason {
  if (!(TICKET_MIGRATION_REFUSAL_REASONS as readonly string[]).includes(reason)) throw corrupt(doc, 'a refusal reason the model does not have');
  return reason as TicketMigrationRefusalReason;
}

const toAggregate = (doc: TicketMigrationDoc): TicketMigration =>
  TicketMigration.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    toVersion: doc.toVersion,
    statusMapping: doc.statusMapping.map((pair) => ({ fromStatusId: fromBinary(pair.fromStatusId), toStatusId: fromBinary(pair.toStatusId) })),
    requestedBy: fromBinary(doc.requestedBy),
    state: stateOf(doc),
    ticketTotal: doc.ticketTotal,
    passed: doc.passed,
    statusChanged: doc.statusChanged,
    refusedTotal: doc.refusedTotal,
    refused: doc.refused.map((ticket) => ({ ticketId: fromBinary(ticket.ticketId), reason: reasonOf(doc, ticket.reason) })),
    cursor: doc.cursor === null ? null : { workflowVersion: doc.cursor.workflowVersion, ticketId: fromBinary(doc.cursor.ticketId) },
    requestedAt: doc.requestedAt,
    finishedAt: doc.finishedAt,
  });

function toDocument(s: TicketMigrationSnapshot): Omit<TicketMigrationDoc, 'version' | 'tenantId'> {
  return {
    _id: toBinary(s.id),
    productId: toBinary(s.productId),
    toVersion: s.toVersion,
    statusMapping: s.statusMapping.map((pair) => ({ fromStatusId: toBinary(pair.fromStatusId), toStatusId: toBinary(pair.toStatusId) })),
    requestedBy: toBinary(s.requestedBy),
    state: s.state,
    active: s.state === TicketMigrationState.RUNNING,
    ticketTotal: s.ticketTotal,
    passed: s.passed,
    statusChanged: s.statusChanged,
    refusedTotal: s.refusedTotal,
    refused: s.refused.map((ticket) => ({ ticketId: toBinary(ticket.ticketId), reason: ticket.reason })),
    cursor: s.cursor === null ? null : { workflowVersion: s.cursor.workflowVersion, ticketId: toBinary(s.cursor.ticketId) },
    requestedAt: s.requestedAt,
    finishedAt: s.finishedAt,
  };
}

/**
 * `ticket_migrations` (ADR-0142 §5) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version.
 * The unique partial index on the tenant and the product of the running passes is the one-running-pass-per-product rule: its violation is
 * `TicketMigrationInProgressError`.
 */
export class MongoTicketMigrationRepository implements TicketMigrationRepository {
  constructor(
    private readonly migrations: TenantScopedCollection<TicketMigrationDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<TicketMigration>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.migrations.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findRunning(productId: string): Promise<Option<TicketMigration>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const doc = await this.migrations.findOne({ productId: toBinary(product), active: true });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findLatest(productId: string): Promise<Option<TicketMigration>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    // The driver's collection, not the model: Mongoose casts a BSON UUID, and the order is the one of `_id` (UUIDv7).
    const [doc] = await this.migrations.driver.find({ productId: toBinary(product) }, { sort: { _id: -1 }, limit: 1 });
    return doc === undefined ? None : Some(toAggregate(doc));
  }

  async save(migration: TicketMigration): Promise<Result<void, ConcurrencyError | TicketMigrationInProgressError>> {
    try {
      return await this.writer.saveAggregate(this.migrations, migration, { aggregateType: AGGREGATE_TYPE, document: toDocument(migration.toSnapshot()) });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows that this one means a second running pass of the product.
      if (isDuplicateKeyOn(error, ...(Object.keys(TICKET_MIGRATION_RUNNING_INDEX_KEY) as ['tenantId', 'productId']))) return Err(new TicketMigrationInProgressError());
      throw error;
    }
  }
}
