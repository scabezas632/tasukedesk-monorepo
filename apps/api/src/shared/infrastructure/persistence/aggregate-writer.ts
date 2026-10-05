import type { Model } from 'mongoose';
import type { EventRecorder } from '../../application/event-recorder.js';
import type { UnitOfWork } from '../../application/unit-of-work.js';
import type { AggregateRoot } from '../../kernel/aggregate-root.js';
import type { DomainEvent } from '../../kernel/domain-event.js';
import { ConcurrencyError } from '../../kernel/domain-error.js';
import { Err, Ok } from '../../kernel/result.js';
import type { Result } from '../../kernel/result.js';
import { isDuplicateKeyOn } from './mongo-errors.js';
import type { OutboxMapper } from './outbox.mapper.js';
import type { OutboxDoc } from './outbox.schema.js';
import type { Binary } from './uuid-binary.js';

/** Every aggregate document carries the version used for optimistic concurrency (not Mongoose's `__v`). */
export interface VersionedDoc {
  _id: Binary;
  version: number;
}

export interface AggregateSave<TDoc extends VersionedDoc> {
  /** For the ConcurrencyError only. */
  readonly aggregateType: string;
  /** Canonical text of the aggregate id. */
  readonly id: string;
  /** Version the aggregate was loaded with; 0 means it is new. */
  readonly expectedVersion: number;
  /** Mapper output without the version: this writer owns it. */
  readonly document: Omit<TDoc, 'version'>;
  /** The events to persist with the aggregate (`saveAggregate` takes them from the aggregate). */
  readonly events: readonly DomainEvent[];
}

/**
 * Persists an aggregate and its events in ONE transaction: both commit or neither does (ADR-0021).
 *
 * The write is a conditional update on `{ _id, version: expected }`; zero matches (or a second insert of the
 * same id) is `Err(ConcurrencyError)`, returned before any outbox row is written, so the unit of work rolls
 * back. Driver faults are not caught. It joins an enclosing unit of work, so a use case can save several
 * aggregates atomically.
 *
 * Only a duplicate key on the aggregate identity (`_id`) is a concurrency conflict (someone created it first).
 * A violation of any other unique index (a ticket number, an external id) is a different problem that no reload
 * can fix: it is rethrown as the driver fault, and the repository that owns that index translates it into the
 * specific `Err` it means (errors-and-results, rule 9) because only it knows the business meaning.
 *
 * The events are read before the transaction opens: if the driver re-runs it after a transient error, the
 * callback re-runs with the same events and no aggregate state is touched. Prefer `saveAggregate`, which
 * leaves them on the aggregate until the commit succeeded.
 */
export class AggregateWriter implements EventRecorder {
  constructor(
    private readonly tx: UnitOfWork,
    private readonly outbox: Model<OutboxDoc>,
    private readonly mapper: OutboxMapper,
  ) {}

  /**
   * Records events that changed NO aggregate (`EventRecorder`): the facts the audit trail keeps and that no aggregate saves, such as a person being let in by the token
   * exchange. Version 0 says "no aggregate version" (an aggregate's first change is 1; the version is an ordering hint, never a gap detector). Every payload is validated
   * against its contract BEFORE anything is written (one that breaks it throws, so personal data cannot be recorded), and the rows join an enclosing unit of work.
   */
  async record(events: readonly DomainEvent[]): Promise<void> {
    if (events.length === 0) return;
    const outboxDocs = events.map((event) => this.mapper.toDocument(event, { aggregateVersion: 0 }));
    await this.tx.run(async (): Promise<Result<void, never>> => {
      await this.outbox.insertMany(outboxDocs, { ordered: true });
      return Ok(undefined);
    });
  }

  /**
   * `save` for an aggregate root: takes its events with `peekEvents` and acknowledges them only after the
   * OUTERMOST commit (`afterCommit`): inside a larger unit of work a later rollback must not lose them. On `Err`
   * or a thrown fault they stay recorded, so retrying the same instance loses nothing.
   */
  async saveAggregate<TDoc extends VersionedDoc>(
    model: Model<TDoc>,
    aggregate: AggregateRoot<string>,
    spec: Omit<AggregateSave<TDoc>, 'id' | 'expectedVersion' | 'events'>,
  ): Promise<Result<void, ConcurrencyError>> {
    const events = aggregate.peekEvents();
    const result = await this.save(model, { ...spec, id: aggregate.id, expectedVersion: aggregate.version, events });
    if (result.isOk()) this.tx.afterCommit(() => aggregate.acknowledgeEvents(events));
    return result;
  }

  async save<TDoc extends VersionedDoc>(model: Model<TDoc>, spec: AggregateSave<TDoc>): Promise<Result<void, ConcurrencyError>> {
    const aggregateVersion = spec.expectedVersion + 1;
    // Validates every payload against its contract first: a bad event throws before a transaction exists.
    const outboxDocs = spec.events.map((event) => this.mapper.toDocument(event, { aggregateVersion }));
    const stale = (): Result<void, ConcurrencyError> => Err(new ConcurrencyError(spec.aggregateType, spec.id));

    return this.tx.run(async (): Promise<Result<void, ConcurrencyError>> => {
      if (spec.expectedVersion === 0) {
        try {
          await model.create([{ ...spec.document, version: aggregateVersion }] as never);
        } catch (error) {
          if (isDuplicateKeyOn(error, '_id')) return stale(); // somebody created it first
          throw error;
        }
      } else {
        const { _id, ...fields } = spec.document; // the id is the filter, never part of the $set
        const updated = await model.updateOne(
          { _id, version: spec.expectedVersion },
          { $set: { ...fields, version: aggregateVersion } },
        );
        if (updated.matchedCount === 0) return stale(); // nothing written yet
      }
      if (outboxDocs.length > 0) await this.outbox.insertMany(outboxDocs, { ordered: true });
      return Ok(undefined);
    });
  }
}
