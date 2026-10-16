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
import type { OutboxSequencer } from './ticket-event-sequencer.js';
import { readyFor } from './tenant-models.js';
import { TenantIsolationError, TenantScopedCollection } from './tenant-scoped-collection.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { UnscopedDoc } from './tenant-scoped-collection.js';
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
  /** Mapper output without the version (this writer owns it) and without the tenant (a tenant-scoped collection stamps it). */
  readonly document: Omit<UnscopedDoc<TDoc>, 'version'>;
  /** The events to persist with the aggregate (`saveAggregate` takes them from the aggregate). */
  readonly events: readonly DomainEvent[];
}

/**
 * Where an aggregate is written: a tenant-scoped collection (ADR-0030), which adds the tenant to the insert and to the version guard, or a plain
 * model for the collections that are not tenant-scoped yet.
 */
export type AggregateStore<TDoc extends VersionedDoc> = TenantScopedCollection<TDoc> | Model<TDoc>;

interface AggregateWrites {
  insert(document: object): Promise<void>;
  /** The number of documents the conditional update matched. */
  update(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<number>;
}

function writesOf<TDoc extends VersionedDoc>(store: AggregateStore<TDoc>): AggregateWrites {
  if (store instanceof TenantScopedCollection) {
    return {
      insert: (document) => store.create([document as UnscopedDoc<TDoc>]),
      update: async (filter, update) => (await store.updateOne(filter, update)).matchedCount,
    };
  }
  return {
    insert: async (document) => {
      await store.create([document] as never);
    },
    update: async (filter, update) => (await store.updateOne(filter as never, update)).matchedCount,
  };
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
/** Every event was recorded by an actor of `tenantId`, the tenant of the work in progress; otherwise nothing is written (fails closed, names no tenant). */
function assertEventsOf(tenantId: TenantId, events: readonly DomainEvent[]): void {
  if (events.some((event) => event.tenantId !== tenantId)) throw new TenantIsolationError('An event of another tenant than the work in progress cannot be written');
}

export class AggregateWriter implements EventRecorder {
  /**
   * `tenants`: the ambient tenant, for the events that changed no aggregate (`record`). The app always wires it; a test of the outbox mechanics alone may leave it
   * out. Over a tenant-scoped store the store's own tenant is the one checked, so a save is always checked.
   */
  constructor(
    private readonly tx: UnitOfWork,
    private readonly outbox: Model<OutboxDoc>,
    private readonly mapper: OutboxMapper,
    private readonly tenants?: Pick<TenantContext, 'current'>,
    /** D32: numbers the events of a ticket's thread inside the unit of work that writes them. The app always wires it; a test of other mechanics may leave it out. */
    private readonly sequencer?: OutboxSequencer,
  ) {}

  /**
   * Records events that changed NO aggregate (`EventRecorder`): the facts the audit trail keeps and that no aggregate saves, such as a person being let in by the token
   * exchange. Version 0 says "no aggregate version" (an aggregate's first change is 1; the version is an ordering hint, never a gap detector). Every payload is validated
   * against its contract BEFORE anything is written (one that breaks it throws, so personal data cannot be recorded), and the rows join an enclosing unit of work.
   */
  async record(events: readonly DomainEvent[]): Promise<void> {
    if (events.length === 0) return;
    if (this.tenants !== undefined) assertEventsOf(this.tenants.current(), events);
    const outboxDocs = events.map((event) => this.mapper.toDocument(event, { aggregateVersion: 0 }));
    await this.tx.run(async (): Promise<Result<void, never>> => {
      await this.insertOutbox(outboxDocs); // the outbox of the location of the tenant in context (ADR-0030 §2)
      return Ok(undefined);
    });
  }

  /**
   * Runs `work` in ONE unit of work with the saves it makes (joining an enclosing one): for a repository that writes, besides its aggregate, the entry
   * the global directory keeps of it (ADR-0030 §3), so neither exists without the other. An `Err` or a fault rolls both back.
   */
  atomically<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    return this.tx.run(work);
  }

  /**
   * `save` for an aggregate root: takes its events with `peekEvents` and acknowledges them only after the
   * OUTERMOST commit (`afterCommit`): inside a larger unit of work a later rollback must not lose them. On `Err`
   * or a thrown fault they stay recorded, so retrying the same instance loses nothing.
   */
  async saveAggregate<TDoc extends VersionedDoc>(
    store: AggregateStore<TDoc>,
    aggregate: AggregateRoot<string>,
    spec: Omit<AggregateSave<TDoc>, 'id' | 'expectedVersion' | 'events'>,
  ): Promise<Result<void, ConcurrencyError>> {
    const events = aggregate.peekEvents();
    const result = await this.save(store, { ...spec, id: aggregate.id, expectedVersion: aggregate.version, events });
    if (result.isOk()) this.tx.afterCommit(() => aggregate.acknowledgeEvents(events));
    return result;
  }

  async save<TDoc extends VersionedDoc>(store: AggregateStore<TDoc>, spec: AggregateSave<TDoc>): Promise<Result<void, ConcurrencyError>> {
    const aggregateVersion = spec.expectedVersion + 1;
    // ADR-0030, tenant before product: the events carry the actor's tenant; over a tenant-scoped store it must be the store's (the context's). The tenants
    // directory (a plain model) belongs to no tenant and is written before any exists (the default tenant's seeder).
    if (store instanceof TenantScopedCollection) assertEventsOf(store.tenantId(), spec.events);
    // Validates every payload against its contract first: a bad event throws before a transaction exists.
    const outboxDocs = spec.events.map((event) => this.mapper.toDocument(event, { aggregateVersion }));
    const stale = (): Result<void, ConcurrencyError> => Err(new ConcurrencyError(spec.aggregateType, spec.id));
    const writes = writesOf(store);

    return this.tx.run(async (): Promise<Result<void, ConcurrencyError>> => {
      if (spec.expectedVersion === 0) {
        try {
          await writes.insert({ ...spec.document, version: aggregateVersion });
        } catch (error) {
          if (isDuplicateKeyOn(error, '_id')) return stale(); // somebody created it first
          throw error;
        }
      } else {
        const { _id, ...fields } = spec.document; // the id is the filter, never part of the $set
        const matched = await writes.update({ _id, version: spec.expectedVersion }, { $set: { ...fields, version: aggregateVersion } });
        if (matched === 0) return stale(); // nothing written yet (another tenant's document never matches)
      }
      if (outboxDocs.length > 0) {
        await this.insertOutbox(outboxDocs); // the outbox of the aggregate's location (ADR-0030 §2): the same unit of work cannot reach another
      }
      return Ok(undefined);
    });
  }

  /**
   * Inside the unit of work: numbers the rows of a ticket's thread (their counters change, and roll back, with this very transaction; a re-run after a
   * transient error numbers them again from the committed counters), then inserts them in the order given.
   */
  private async insertOutbox(rows: readonly OutboxDoc[]): Promise<void> {
    const numbered = this.sequencer === undefined ? rows : await this.sequencer.number(rows);
    await readyFor(this.outbox);
    await this.outbox.insertMany([...numbered], { ordered: true });
  }
}
