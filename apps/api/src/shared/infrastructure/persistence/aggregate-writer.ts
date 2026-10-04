import type { Model } from 'mongoose';
import type { UnitOfWork } from '../../application/unit-of-work.js';
import type { DomainEvent } from '../../kernel/domain-event.js';
import { ConcurrencyError } from '../../kernel/domain-error.js';
import { Err, Ok } from '../../kernel/result.js';
import type { Result } from '../../kernel/result.js';
import { isDuplicateKey } from './mongo-errors.js';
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
  /** `aggregate.pullEvents()`, taken before the call. */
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
 * The events must be pulled before calling `save`: if the driver re-runs the transaction after a transient
 * error, this callback re-runs with the same events and no aggregate state is touched.
 */
export class AggregateWriter {
  constructor(
    private readonly tx: UnitOfWork,
    private readonly outbox: Model<OutboxDoc>,
    private readonly mapper: OutboxMapper,
  ) {}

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
          if (isDuplicateKey(error)) return stale(); // somebody created it first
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
