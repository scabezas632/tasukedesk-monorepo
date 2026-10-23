import { isTaskType } from '../../application/scheduler.js';
import type { ScheduledTaskLookup, ScheduledTaskRef, Scheduler, ScheduleTask, TaskPayload } from '../../application/scheduler.js';
import type { Clock } from '../../kernel/clock.js';
import type { IdGenerator } from '../../kernel/id-generator.js';
import { canonicalUuid } from '../../kernel/uuid.js';
import { isDuplicateKey } from '../persistence/mongo-errors.js';
import { inAmbientTransaction } from '../persistence/mongo.setup.js';
import type { TenantScopedCollection, UnscopedDoc } from '../persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../persistence/uuid-binary.js';
import { FINISHED_TASK_RETENTION_MS, ScheduledTaskStatus } from './scheduled-task.schema.js';
import type { ScheduledTaskDoc } from './scheduled-task.schema.js';

const MAX_DEDUPE_KEY_LENGTH = 200;

const isPlainObject = (value: unknown): value is TaskPayload => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** A bug in the caller, never input: a task the runner could not run or the store could not keep. */
function assertTask(task: ScheduleTask): void {
  if (!isTaskType(task.type)) throw new RangeError('A task type is a lowercase dotted kebab name');
  if (!(task.runAt instanceof Date) || Number.isNaN(task.runAt.getTime())) throw new RangeError('A task is due at a valid date');
  if (!isPlainObject(task.payload)) throw new RangeError('A task payload is a plain object');
  if (task.dedupeKey !== undefined && (task.dedupeKey.length === 0 || task.dedupeKey.length > MAX_DEDUPE_KEY_LENGTH)) {
    throw new RangeError(`A dedupe key has 1 to ${MAX_DEDUPE_KEY_LENGTH} characters`);
  }
  if (task.sequence !== undefined && [task.sequence.key, task.sequence.position].some((part) => typeof part !== 'string' || part.length === 0 || part.length > MAX_DEDUPE_KEY_LENGTH)) {
    throw new RangeError(`A sequence key and position have 1 to ${MAX_DEDUPE_KEY_LENGTH} characters`);
  }
}

/**
 * A task under the same dedupe key was created concurrently and the unit of work in progress cannot read it: the refused write aborted its transaction.
 * A fault (the unit of work fails); MongoDB reports such a race inside a transaction as a transient write conflict, which the driver re-runs instead.
 */
export class ScheduledTaskConflictError extends Error {
  constructor(options?: ErrorOptions) {
    super('A scheduled task with the same dedupe key was created concurrently inside a unit of work', options);
    this.name = 'ScheduledTaskConflictError';
  }
}

/**
 * The `Scheduler` and `ScheduledTaskLookup` ports over `scheduled_tasks` (ADR-0006), through the tenant chokepoint: a task belongs to the tenant of the context, and every write joins
 * the ambient unit of work (Mongoose's transaction storage), so a task commits or rolls back with the change that scheduled it.
 */
export class MongoScheduler implements Scheduler, ScheduledTaskLookup {
  constructor(
    private readonly tasks: TenantScopedCollection<ScheduledTaskDoc>,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async schedule(task: ScheduleTask): Promise<ScheduledTaskRef> {
    assertTask(task);
    const id = this.ids.next();
    const doc: UnscopedDoc<ScheduledTaskDoc> = {
      _id: toBinary(id),
      type: task.type,
      payload: { ...task.payload },
      runAt: task.runAt,
      status: ScheduledTaskStatus.PENDING,
      attempts: 0,
      claimedBy: null,
      leaseUntil: null,
      lastError: null,
      createdAt: this.clock.now(),
      finishedAt: null,
      ...(task.sequence === undefined ? {} : { sequenceKey: task.sequence.key, sequencePosition: task.sequence.position }),
    };
    if (task.dedupeKey === undefined) {
      await this.tasks.create([doc]);
      return { id, created: true };
    }
    return this.scheduleOnce(task.dedupeKey, id, doc);
  }

  /**
   * Inserts `doc` under `dedupeKey` unless a task holds the key (it exists only on active tasks). An upsert, so the answer is one atomic step.
   * - Outside a unit of work, two callers that race both upsert, and the one the unique index refuses reads the winner on its second try.
   * - Inside one, the race is a transient write conflict that the driver answers by re-running the whole unit of work, which then reads the winner. A
   *   duplicate key there has already aborted the transaction, so it is never retried in it: it fails the unit of work as a `ScheduledTaskConflictError`.
   */
  private async scheduleOnce(dedupeKey: string, id: string, doc: UnscopedDoc<ScheduledTaskDoc>): Promise<ScheduledTaskRef> {
    const upsert = () => this.tasks.findOneAndUpdate({ dedupeKey }, { $setOnInsert: doc }, { upsert: true });
    let found: ScheduledTaskDoc | null;
    try {
      found = await upsert();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      if (inAmbientTransaction()) throw new ScheduledTaskConflictError({ cause: error });
      found = await upsert();
    }
    if (found === null) throw new Error('An upsert answered no document');
    const foundId = fromBinary(found._id);
    return { id: foundId, created: foundId === id };
  }

  cancel(id: string): Promise<boolean> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return Promise.resolve(false);
    return this.cancelPending({ _id: toBinary(canonical) });
  }

  cancelByKey(dedupeKey: string): Promise<boolean> {
    return this.cancelPending({ dedupeKey });
  }

  async isHeld(dedupeKey: string): Promise<boolean> {
    const live = { $or: [{ status: ScheduledTaskStatus.PENDING }, { status: ScheduledTaskStatus.RUNNING, leaseUntil: { $gt: this.clock.now() } }] };
    return (await this.tasks.findOne({ dedupeKey, ...live }, { projection: { _id: 1 } })) !== null;
  }

  /** Only a PENDING task: a running one is already doing its work, and a finished one has nothing left to cancel. */
  private async cancelPending(filter: Record<string, unknown>): Promise<boolean> {
    const now = this.clock.now();
    const { matchedCount } = await this.tasks.updateOne(
      { ...filter, status: ScheduledTaskStatus.PENDING },
      { $set: { status: ScheduledTaskStatus.CANCELLED, finishedAt: now, purgeAt: new Date(now.getTime() + FINISHED_TASK_RETENTION_MS) }, $unset: { dedupeKey: '' } },
    );
    return matchedCount === 1;
  }
}
