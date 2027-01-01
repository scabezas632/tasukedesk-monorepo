import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { PermanentHandlerError } from '../../application/permanent-handler-error.js';
import { DEFAULT_RETRY_POLICY, decideRetry } from '../../application/scheduled-task-handler.js';
import type { RetryPolicy, TaskOutcome } from '../../application/scheduled-task-handler.js';
import { NOOP_METRICS } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';
import { isTaskPayload, isTaskType } from '../../application/scheduler.js';
import type { Clock } from '../../kernel/clock.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import { classifyError, describeError } from '../safe-error-code.js';
import { locationKey, TenantLocationError } from '../persistence/tenant-models.js';
import type { DataLocation, TenantModels } from '../persistence/tenant-models.js';
import { TenantIsolationError } from '../persistence/tenant-scoped-collection.js';
import { fromBinary } from '../persistence/uuid-binary.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { FINISHED_TASK_RETENTION_MS, ScheduledTaskStatus } from './scheduled-task.schema.js';
import type { ScheduledTaskDoc, ScheduledTaskError } from './scheduled-task.schema.js';
import type { ScheduledTaskHandlerRegistry } from './scheduled-task-handler-registry.js';
import { SCHEDULER_LEASE_LOST, SCHEDULER_RUN_DURATION, SCHEDULER_RUNS } from './scheduler.metrics.js';
import type { SchedulerRunOutcome } from './scheduler.metrics.js';

/** Where the runner finds tasks: every tenant location, the `scheduled_tasks` of each, and the location each tenant lives in (as for the outbox). */
export interface TaskLocations {
  /** The key of every tenant location, the shared one first. */
  all(): Promise<readonly string[]>;
  /** The tasks of one location, ready; throws when that location cannot be served. */
  tasksAt(location: string): Promise<Model<ScheduledTaskDoc>>;
  /** The key of the location `tenantId` lives in; throws for a tenant the directory does not know. */
  locationOf(tenantId: TenantId): Promise<string>;
}

/** The tasks of every location of the registry (`TenantModels`): the shared one first, then each database of its own. */
export function taskLocationsOf(models: TenantModels): TaskLocations {
  const known = new Map<string, DataLocation>();
  return {
    all: async () => {
      const locations = await models.locations();
      for (const location of locations) known.set(locationKey(location), location);
      return locations.map(locationKey);
    },
    tasksAt: (location) => {
      const found = known.get(location);
      return found === undefined ? Promise.reject(new TenantLocationError('An unknown tenant location')) : models.modelAt<ScheduledTaskDoc>(found, 'ScheduledTask');
    },
    locationOf: async (tenantId) => locationKey(await models.locationOf(tenantId)),
  };
}

/** One collection only, where every tenant lives: a test of the runner's mechanics alone. */
export const singleTaskStore = (tasks: Model<ScheduledTaskDoc>): TaskLocations => ({
  all: () => Promise.resolve([locationKey({ kind: 'SHARED' })]),
  tasksAt: () => Promise.resolve(tasks),
  locationOf: () => Promise.resolve(locationKey({ kind: 'SHARED' })),
});

export interface SchedulerRunnerConfig {
  /** How long the runner sleeps when nothing was due (`SCHEDULER_POLL_INTERVAL_MS`). */
  readonly pollIntervalMs: number;
  /** Tasks run at once by this runner (`SCHEDULER_CONCURRENCY`). */
  readonly concurrency: number;
  /** How long a claim is valid. A runner that dies mid-run loses its tasks after this long; a live one renews it. */
  readonly leaseMs: number;
  /** How often a live run renews its lease (well under `leaseMs`). */
  readonly heartbeatMs: number;
  /** How long `stop()` waits for the runs in flight before it gives their leases back. */
  readonly shutdownGraceMs: number;
}

export const DEFAULT_RUNNER_CONFIG: SchedulerRunnerConfig = { pollIntervalMs: 2000, concurrency: 4, leaseMs: 60_000, heartbeatMs: 20_000, shutdownGraceMs: 10_000 };

export interface RunnerOptions {
  /** Identifies the claimer in `claimedBy`. */
  readonly workerId: string;
}

/** A task this runner holds: the claim (its attempt number included) and the collection of its location. */
interface Claimed {
  readonly location: string;
  readonly tasks: Model<ScheduledTaskDoc>;
  readonly doc: ScheduledTaskDoc;
}

/**
 * How long a task waits when the directory could not say where its tenant lives (a transient fault, not an attempt): 30 s, doubled at every pause in a
 * row, at most 10 minutes, so a directory that stays down is asked less and less often, and never again for a task once a lookup works.
 */
export const LOCATION_RETRY_MS = 30_000;
export const MAX_LOCATION_RETRY_MS = 600_000;
export const locationPauseMs = (pausesBefore: number): number => Math.min(MAX_LOCATION_RETRY_MS, LOCATION_RETRY_MS * 2 ** Math.min(pausesBefore, 20));

const LEASE_EXHAUSTED: ScheduledTaskError = { name: 'LeaseExpired', code: 'MAX_ATTEMPTS_EXHAUSTED' };
const UNKNOWN_TYPE: ScheduledTaskError = { name: 'UnknownTaskType' };
const RETRY_REQUESTED: ScheduledTaskError = { name: 'RetryRequested' };
const INVALID_OUTCOME: ScheduledTaskError = { name: 'InvalidTaskOutcome' };

const isValidDate = (value: unknown): value is Date => value instanceof Date && !Number.isNaN(value.getTime());

/** Does `outcome` say something the runner can act on? A handler is code, but its answer is checked before it moves a task. */
function isReadable(outcome: unknown): outcome is TaskOutcome {
  if (typeof outcome !== 'object' || outcome === null) return false;
  const value = outcome as { kind?: unknown; runAt?: unknown; payload?: unknown; until?: unknown; at?: unknown };
  switch (value.kind) {
    case 'COMPLETED':
      return true;
    case 'RESCHEDULED':
      return isValidDate(value.runAt) && (value.payload === undefined || isTaskPayload(value.payload));
    case 'DEFERRED':
      return isValidDate(value.until);
    case 'RETRY':
      return value.at === undefined || isValidDate(value.at);
    default:
      return false;
  }
}

/**
 * The scheduler's runner (ADR-0006): claims due tasks with an atomic conditional update and a lease, runs each handler inside the task's tenant (ADR-0030),
 * and records what the handler answered. It runs in no tenant itself and serves every tenant location in turn (ADR-0030 §2), like the outbox dispatcher.
 *
 * - Claim: `PENDING` and due, or `RUNNING` with an expired lease (its runner died), becomes `RUNNING` with `claimedBy`, `leaseUntil` and one more attempt, in
 *   one `findOneAndUpdate`: two runners (replicas, or the API and a `scheduler` role) never hold the same task. A live run renews its lease every
 *   `heartbeatMs`; every later write is guarded by this very claim (runner and attempt), so a runner that lost its lease changes nothing.
 * - Outcomes: see `TaskOutcome`. A thrown error retries by the type's policy; a `PermanentHandlerError`, a type with no handler, a reclaim past the last
 *   attempt, a tenant the directory does not know and a task outside its tenant's location fail at once. A directory that cannot answer for now pauses
 *   the task without spending an attempt. A store that cannot record an outcome leaves the claim to its lease. `FAILED` is kept and never retried.
 * - Concurrency: up to `concurrency` runs at once, each lane claiming its next task as soon as it is free. A type with a cap of its own
 *   (`ScheduledTaskHandler.concurrency`) is not claimed while this runner runs that many of it; a claim that finds it full (another lane got there in the
 *   meantime) is given back untouched, its attempt returned.
 * - Sequences (`TaskSequence`): a claimed task whose sequence has an earlier task still pending or running is given back untouched (its attempt returned)
 *   and not claimed again in the pass until a run ends; so the tasks of one sequence run one at a time and in order, and other sequences run beside them. A
 *   check that fails gives the claim back the same way (no attempt spent) before the location is skipped for the pass.
 * - Shutdown: `stop()` stops claiming, waits up to `shutdownGraceMs` for the runs in flight, then gives the lease of each one still running back (`PENDING`,
 *   due now, its attempt returned) so another runner takes it at once instead of after the lease.
 * - Logs: task id, type, attempt and the error's name and code; never the payload (golden rule 7).
 * - Metrics (SP-14): each recorded outcome by type, the handler's duration, and a run whose outcome landed on a lost lease; the type only, never an id.
 *
 * Delivery is at least once: a run whose runner dies, or that outlives a lost lease, runs again. Handlers are idempotent.
 */
export class ScheduledTaskRunner {
  private readonly logger = new Logger(ScheduledTaskRunner.name);
  /** Identity of the loop that may run, `undefined` while stopped (see InProcessEventDispatcher: a flag could not tell an old loop from a new one). */
  private current: symbol | undefined;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;
  /** False once `stop()` began: no lane claims another task. */
  private accepting = true;
  private readonly inFlight = new Map<string, Claimed>();
  /** Where the next claim starts, so that no location starves the others. */
  private cursor = 0;
  /** The runs of this runner by type, for the types with a cap of their own (`ScheduledTaskHandler.concurrency`, ADR-0079 §9). */
  private readonly runningByType = new Map<string, number>();

  constructor(
    private readonly locations: TaskLocations,
    private readonly handlers: ScheduledTaskHandlerRegistry,
    private readonly tenants: TenantContext,
    private readonly clock: Clock,
    private readonly config: SchedulerRunnerConfig,
    private readonly options: RunnerOptions,
    private readonly metrics: Metrics = NOOP_METRICS,
  ) {}

  /** Starts the loop and seals the handler registry: handlers must be registered before the first claim. */
  start(): void {
    if (this.current !== undefined) return;
    this.handlers.seal();
    this.accepting = true;
    const mine = Symbol('scheduler-loop');
    this.current = mine;
    this.loop = this.run(mine, this.loop);
  }

  /** Stops claiming, waits for the runs in flight up to the grace period, then releases the leases of those still running. */
  async stop(): Promise<void> {
    this.accepting = false;
    this.current = undefined;
    this.wake?.();
    const loop = this.loop;
    let timer: NodeJS.Timeout | undefined;
    const graceOver = new Promise<'grace over'>((resolve) => {
      timer = setTimeout(() => resolve('grace over'), this.config.shutdownGraceMs);
    });
    const ended = await Promise.race([(loop ?? Promise.resolve()).then(() => 'ended' as const), graceOver]);
    clearTimeout(timer);
    if (ended === 'grace over') await this.releaseInFlight();
    else if (this.loop === loop) this.loop = undefined;
  }

  /** Runs every task that is due, up to `concurrency` at once, until none is left. Returns how many it claimed. Also callable without `start()`. */
  async runDue(): Promise<number> {
    const locations = await this.locations.all();
    const unavailable = new Set<string>(); // a location that failed is not asked again in this pass (one log line, not one per lane)
    // Tasks held back by an earlier task of their sequence: not claimed again in this pass until a run ends (which may be the one they wait for).
    const held: HeldBack = { runsEnded: 0, tasks: new Map() };
    let claimed = 0;
    const lane = async (): Promise<void> => {
      while (this.accepting) {
        const next = await this.claimAny(locations, unavailable, held);
        if (next === undefined) return;
        claimed += 1;
        try {
          await this.execute(next);
        } catch (error) {
          // The store failed while recording an outcome: the lease runs out and the task runs again.
          this.logger.error(`scheduled_task_record_failed taskId=${idOf(next.doc)} type=${typeOf(next.doc)} attempt=${next.doc.attempts} ${describeError(error)}`);
        } finally {
          this.release(next.doc);
          held.runsEnded += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: this.config.concurrency }, lane));
    return claimed;
  }

  private async run(mine: symbol, previous: Promise<void> | undefined): Promise<void> {
    if (previous !== undefined) await previous;
    while (this.current === mine) {
      let claimed = 0;
      try {
        claimed = await this.runDue();
      } catch (error) {
        this.logger.error(`scheduler_tick_failed ${describeError(error)}`);
      }
      if (claimed === 0 && this.current === mine) await this.sleep(this.config.pollIntervalMs);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.wake = undefined;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }

  /** The next due task of any location, starting from a different one each time. */
  private async claimAny(locations: readonly string[], unavailable: Set<string>, held: HeldBack): Promise<Claimed | undefined> {
    const start = this.cursor;
    this.cursor = (this.cursor + 1) % Math.max(1, locations.length);
    for (let offset = 0; offset < locations.length; offset += 1) {
      const location = locations[(start + offset) % locations.length];
      if (location === undefined || unavailable.has(location)) continue;
      try {
        const tasks = await this.locations.tasksAt(location);
        for (let doc = await this.claimNext(tasks, held); doc !== null; doc = await this.claimNext(tasks, held)) {
          // Counted before the check: a run that ends while it is asked may be the one it waits for, so the task stays claimable then.
          const runsEnded = held.runsEnded;
          // Reserved at once, before any other await, so two lanes cannot both pass a cap; the next claim then leaves the full type out.
          if (!this.reserve(doc)) {
            await this.giveBack(tasks, doc);
            continue;
          }
          let heldBack: boolean;
          try {
            heldBack = await this.checkedHeldBack(tasks, doc);
          } catch (error) {
            this.release(doc);
            throw error;
          }
          if (!heldBack) return { location, tasks, doc };
          this.release(doc);
          await this.giveBack(tasks, doc);
          held.tasks.set(idOf(doc), { id: doc._id, runsEnded });
        }
      } catch (error) {
        if (!unavailable.has(location)) this.logger.error(`scheduler_location_failed ${describeError(error)}`);
        unavailable.add(location);
      }
    }
    return undefined;
  }

  private claimNext(tasks: Model<ScheduledTaskDoc>, held: HeldBack): Promise<ScheduledTaskDoc | null> {
    const now = this.clock.now();
    const due = { $or: [{ status: ScheduledTaskStatus.PENDING, runAt: { $lte: now } }, { status: ScheduledTaskStatus.RUNNING, leaseUntil: { $lte: now } }] };
    const waiting = [...held.tasks.values()].filter((task) => task.runsEnded === held.runsEnded).map((task) => task.id);
    const full = this.fullTypes();
    return tasks
      .findOneAndUpdate(
        { ...due, ...(waiting.length === 0 ? {} : { _id: { $nin: waiting } }), ...(full.length === 0 ? {} : { type: { $nin: full } }) },
        { $set: { status: ScheduledTaskStatus.RUNNING, claimedBy: this.options.workerId, leaseUntil: this.leaseFrom(now) }, $inc: { attempts: 1 } },
        { sort: { runAt: 1 }, returnDocument: 'after', lean: true },
      )
      .exec();
  }

  /** The capped types this runner runs as many of as their cap allows: left out of the next claim. */
  private fullTypes(): string[] {
    return [...this.handlers.concurrencyLimits()].filter(([type, limit]) => (this.runningByType.get(type) ?? 0) >= limit).map(([type]) => type);
  }

  /** Takes a place for a claimed task of a capped type; false when its type is full (another lane claimed one meanwhile). Other types always pass. */
  private reserve(doc: ScheduledTaskDoc): boolean {
    const limit = this.handlers.concurrencyLimits().get(doc.type);
    if (limit === undefined) return true;
    const running = this.runningByType.get(doc.type) ?? 0;
    if (running >= limit) return false;
    this.runningByType.set(doc.type, running + 1);
    return true;
  }

  private release(doc: ScheduledTaskDoc): void {
    const running = this.runningByType.get(doc.type);
    if (running === undefined) return;
    if (running <= 1) this.runningByType.delete(doc.type);
    else this.runningByType.set(doc.type, running - 1);
  }

  /**
   * Is an earlier task of its sequence (`TaskSequence`) still pending or running? Asked after the claim, so two lanes that claim the tasks of one sequence at
   * once both see the other: only the earliest runs. The answer can only turn from yes to no (an earlier task ends; none is scheduled before one that ran).
   */
  private async heldBack(tasks: Model<ScheduledTaskDoc>, doc: ScheduledTaskDoc): Promise<boolean> {
    if (doc.sequenceKey === undefined || doc.sequencePosition === undefined) return false;
    const earlier = await tasks
      .exists({
        tenantId: doc.tenantId,
        sequenceKey: doc.sequenceKey,
        sequencePosition: { $lt: doc.sequencePosition },
        status: { $in: [ScheduledTaskStatus.PENDING, ScheduledTaskStatus.RUNNING] },
      })
      .exec();
    return earlier !== null;
  }

  /**
   * `heldBack`, but a check that fails (the store did not answer) gives the claim back first, its attempt returned: the task never ran, so it must not wait
   * for its lease to run out nor spend a run. The fault is then rethrown, and the location is not asked again in this pass.
   */
  private async checkedHeldBack(tasks: Model<ScheduledTaskDoc>, doc: ScheduledTaskDoc): Promise<boolean> {
    try {
      return await this.heldBack(tasks, doc);
    } catch (error) {
      this.logger.warn(`scheduled_task_sequence_check_failed taskId=${idOf(doc)} type=${typeOf(doc)} attempt=${doc.attempts} ${describeError(error)}`);
      await this.giveBack(tasks, doc); // when this fails too, the lease is the last resort (the attempt is then spent)
      throw error;
    }
  }

  /** A task held back by its sequence goes back as it was (pending, same `runAt`, its attempt returned): it waits, it did not run. */
  private async giveBack(tasks: Model<ScheduledTaskDoc>, doc: ScheduledTaskDoc): Promise<void> {
    await tasks.updateOne(this.mine(doc), { $set: { status: ScheduledTaskStatus.PENDING, claimedBy: null, leaseUntil: null }, $inc: { attempts: -1 } }).exec();
  }

  private async execute(claimed: Claimed): Promise<void> {
    const { doc } = claimed;
    const handler = this.handlers.handlerFor(doc.type);
    if (handler === undefined) return this.fail(claimed, UNKNOWN_TYPE);
    const policy = handler.retry ?? DEFAULT_RETRY_POLICY;
    if (doc.attempts > policy.maxAttempts) return this.fail(claimed, LEASE_EXHAUSTED); // its runner died on the last attempt allowed
    let tenantId: TenantId;
    let location: string;
    try {
      tenantId = fromBinary<TenantId>(doc.tenantId);
    } catch (error) {
      return this.fail(claimed, classifyError(error)); // a task without a tenant: no retry repairs it
    }
    try {
      location = await this.locations.locationOf(tenantId);
    } catch (error) {
      // A tenant the directory does not know (or a location this code cannot serve) is for good. Anything else is the directory that could not answer
      // now: the task waits, its attempt given back, so that a blip never loses the work (a reply delivery).
      if (error instanceof TenantLocationError) return this.fail(claimed, classifyError(error));
      return this.pauseUnlocated(claimed, classifyError(error));
    }
    if ((doc.locationPauses ?? 0) > 0) await this.update(claimed, { $unset: { locationPauses: '' } }); // the directory answers again: a next blip starts over
    // ADR-0030 §2: a task runs only from the location its tenant lives in, so whatever the handler writes lands next to it.
    if (location !== claimed.location) return this.fail(claimed, classifyError(new TenantIsolationError('A scheduled task outside the location of its tenant')));

    const id = idOf(doc);
    this.inFlight.set(id, claimed);
    const heartbeat = setInterval(() => void this.renewLease(claimed), this.config.heartbeatMs);
    let ran: { readonly outcome: unknown } | { readonly failure: unknown };
    const started = this.clock.now().getTime();
    try {
      ran = { outcome: await this.tenants.run(tenantId, () => handler.handle({ id, type: doc.type, tenantId, payload: doc.payload, attempt: doc.attempts, runAt: doc.runAt, ...(doc.deferredSince == null ? {} : { deferredSince: doc.deferredSince }) })) };
    } catch (error) {
      ran = { failure: error };
    } finally {
      clearInterval(heartbeat);
      this.inFlight.delete(id);
      this.metrics.observe(SCHEDULER_RUN_DURATION, (this.clock.now().getTime() - started) / 1000, { type: typeOf(doc) });
    }
    // Recording is apart from the run: a store that cannot record the outcome throws to `runDue` (`scheduled_task_record_failed`), and the claim is left to
    // its lease, never written down as a failed run of the handler.
    if ('outcome' in ran) return this.record(claimed, policy, ran.outcome);
    if (ran.failure instanceof PermanentHandlerError) return this.fail(claimed, classifyError(ran.failure));
    return this.retryOrFail(claimed, policy, classifyError(ran.failure));
  }

  /** The tenant's location could not be looked up for now: the task waits (`locationPauseMs`, backing off), its attempt given back (like `DEFERRED`), and keeps its key. */
  private async pauseUnlocated(claimed: Claimed, error: ScheduledTaskError): Promise<void> {
    const until = new Date(this.clock.now().getTime() + locationPauseMs(claimed.doc.locationPauses ?? 0));
    await this.update(claimed, { $set: { status: ScheduledTaskStatus.PENDING, runAt: until, claimedBy: null, leaseUntil: null }, $inc: { attempts: -1, locationPauses: 1 } });
    this.count(claimed, 'DEFERRED');
    this.logger.warn(`scheduled_task_location_unavailable ${this.describe(claimed)} ${errorSuffix(error)}`);
  }

  private async record(claimed: Claimed, policy: RetryPolicy, outcome: unknown): Promise<void> {
    if (!isReadable(outcome)) return this.retryOrFail(claimed, policy, INVALID_OUTCOME);
    switch (outcome.kind) {
      case 'COMPLETED': {
        const now = this.clock.now();
        await this.update(claimed, {
          $set: { status: ScheduledTaskStatus.COMPLETED, finishedAt: now, purgeAt: new Date(now.getTime() + FINISHED_TASK_RETENTION_MS), leaseUntil: null, lastError: null },
          $unset: { dedupeKey: '', deferredSince: '' },
        });
        this.count(claimed, 'COMPLETED');
        this.logger.debug(`scheduled_task_completed ${this.describe(claimed)}`);
        return;
      }
      case 'RESCHEDULED':
        await this.update(claimed, { $set: { status: ScheduledTaskStatus.PENDING, runAt: outcome.runAt, attempts: 0, claimedBy: null, leaseUntil: null, lastError: null, ...(outcome.payload === undefined ? {} : { payload: outcome.payload }) }, $unset: { deferredSince: '' } });
        this.count(claimed, 'RESCHEDULED');
        this.logger.debug(`scheduled_task_rescheduled ${this.describe(claimed)}`);
        return;
      case 'DEFERRED':
        // A pause gives its attempt back: a disconnected mailbox waits instead of burning its retries. The first pause of a streak marks when it began.
        await this.update(claimed, {
          $set: { status: ScheduledTaskStatus.PENDING, runAt: outcome.until, claimedBy: null, leaseUntil: null, deferredSince: claimed.doc.deferredSince ?? this.clock.now() },
          $inc: { attempts: -1 },
        });
        this.count(claimed, 'DEFERRED');
        this.logger.log(`scheduled_task_deferred ${this.describe(claimed)}`);
        return;
      case 'RETRY':
        return this.retryOrFail(claimed, policy, RETRY_REQUESTED, outcome.at);
    }
  }

  private async retryOrFail(claimed: Claimed, policy: RetryPolicy, error: ScheduledTaskError, at?: Date): Promise<void> {
    const decision = decideRetry(policy, claimed.doc.attempts, this.clock.now(), at);
    if (decision.kind === 'GIVE_UP') return this.fail(claimed, error);
    await this.update(claimed, { $set: { status: ScheduledTaskStatus.PENDING, runAt: decision.runAt, lastError: error, claimedBy: null, leaseUntil: null }, $unset: { deferredSince: '' } });
    this.count(claimed, 'RETRY');
    this.logger.warn(`scheduled_task_retry_scheduled ${this.describe(claimed)} ${errorSuffix(error)}`);
  }

  /** `FAILED` is terminal and kept (alert on it); its dedupe key is free again. Only ids and the classification are logged and stored. */
  private async fail(claimed: Claimed, error: ScheduledTaskError): Promise<void> {
    await this.update(claimed, { $set: { status: ScheduledTaskStatus.FAILED, finishedAt: this.clock.now(), lastError: error, leaseUntil: null }, $unset: { dedupeKey: '', deferredSince: '' } });
    this.count(claimed, 'FAILED');
    this.logger.error(`scheduled_task_failed ${this.describe(claimed)} ${errorSuffix(error)}`);
  }

  /** A write that only lands while this runner still holds this very claim (runner and attempt). */
  private async update(claimed: Claimed, change: Record<string, unknown>): Promise<void> {
    const { matchedCount } = await claimed.tasks.updateOne(this.mine(claimed.doc), change).exec();
    if (matchedCount === 0) {
      this.metrics.increment(SCHEDULER_LEASE_LOST, { type: typeOf(claimed.doc) });
      this.logger.warn(`scheduled_task_lease_lost ${this.describe(claimed)}`);
    }
  }

  /** One recorded outcome (even when its write found the lease lost: the run happened, and the lost lease is counted on its own). */
  private count({ doc }: Claimed, outcome: SchedulerRunOutcome): void {
    this.metrics.increment(SCHEDULER_RUNS, { type: typeOf(doc), outcome });
  }

  private async renewLease(claimed: Claimed): Promise<void> {
    try {
      await claimed.tasks.updateOne(this.mine(claimed.doc), { $set: { leaseUntil: this.leaseFrom(this.clock.now()) } }).exec();
    } catch (error) {
      this.logger.warn(`scheduled_task_lease_renewal_failed ${this.describe(claimed)} ${describeError(error)}`);
    }
  }

  /** Gives the claims still running back, due now, their attempt returned: another runner takes them without waiting for the lease. */
  private async releaseInFlight(): Promise<void> {
    const now = this.clock.now();
    for (const claimed of [...this.inFlight.values()]) {
      try {
        await claimed.tasks.updateOne(this.mine(claimed.doc), { $set: { status: ScheduledTaskStatus.PENDING, runAt: now, claimedBy: null, leaseUntil: null }, $inc: { attempts: -1 } }).exec();
        this.logger.warn(`scheduled_task_released ${this.describe(claimed)}`);
      } catch (error) {
        this.logger.error(`scheduled_task_release_failed ${this.describe(claimed)} ${describeError(error)}`);
      }
    }
  }

  private mine(doc: ScheduledTaskDoc) {
    return { _id: doc._id, status: ScheduledTaskStatus.RUNNING, claimedBy: this.options.workerId, attempts: doc.attempts };
  }

  private leaseFrom(now: Date): Date {
    return new Date(now.getTime() + this.config.leaseMs);
  }

  private describe({ doc }: Claimed): string {
    return `taskId=${idOf(doc)} type=${typeOf(doc)} attempt=${doc.attempts}`;
  }
}

const idOf = (doc: ScheduledTaskDoc): string => fromBinary(doc._id);

/**
 * The tasks a pass of `runDue` found held back by their sequence, by id, each with how many runs of the pass had ended when it was checked: it is not claimed
 * again in the pass until another run ends.
 */
interface HeldBack {
  runsEnded: number;
  readonly tasks: Map<string, { readonly id: ScheduledTaskDoc['_id']; readonly runsEnded: number }>;
}

/** A stored type is untrusted: it is logged only when it has the shape of a task type. */
const typeOf = (doc: ScheduledTaskDoc): string => (isTaskType(doc.type) ? doc.type : 'unknown');

const errorSuffix = ({ name, code }: ScheduledTaskError): string => `error=${name}${code === undefined ? '' : ` errorCode=${code}`}`;
