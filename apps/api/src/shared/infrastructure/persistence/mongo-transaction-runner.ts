import { AsyncLocalStorage } from 'node:async_hooks';
import { Logger } from '@nestjs/common';
import type { Connection } from 'mongoose';
import type { UnitOfWork } from '../../application/unit-of-work.js';
import type { Result } from '../../kernel/result.js';
import type { CommitNotifier } from './commit-notifier.js';
import { describeError } from '../safe-error-code.js';
import { configureMongoose, TX_OPTIONS } from './mongo.setup.js';
import type { LocationBinding } from './tenant-models.js';
import { TenantIsolationError } from './tenant-scoped-collection.js';

/** Aborts the transaction while carrying the `Err` the work returned; `run` turns it back into a Result. */
class RollbackSignal<R> extends Error {
  constructor(readonly failure: R) {
    super('rollback');
    this.name = 'RollbackSignal';
  }
}

/**
 * `UnitOfWork` over a Mongo transaction. `save()` of every repository, the inbox and the scheduler go
 * through it, so each works on its own and inside a larger unit of work (a nested call joins).
 *
 * - Ok commits; Err and thrown faults roll back. Faults propagate unchanged.
 * - `afterCommit` callbacks all run after the commit; one that throws is logged (name and code), never propagated.
 * - Session propagation: `connection.transaction()` stores the session in Mongoose's AsyncLocalStorage
 *   (`configureMongoose`), so model calls inside `work` use it with no session argument. Raw driver
 *   collections would not: repositories use models.
 * - Transient errors: `connection.transaction()` delegates to the driver's `withTransaction`, which re-runs
 *   the callback on `TransientTransactionError` (for example a write conflict) and retries a commit that fails
 *   with `UnknownTransactionCommitResult`, for up to 120 s. Hence `work` must be repeatable (see UnitOfWork).
 * - Tenant locations (ADR-0030 §2): the transaction lives on the client, so it reaches every database of it, but one unit of work never spans two tenant
 *   locations. The first model of the tenants' data it touches pins its location (`bindLocation`, called by `TenantModels`); another one throws. The
 *   directory database is no tenant location: it joins as before.
 */
export class MongoTransactionRunner implements UnitOfWork, LocationBinding {
  private readonly logger = new Logger(MongoTransactionRunner.name);
  private readonly active = new AsyncLocalStorage<{ hooks: Array<() => void>; location?: string }>();

  constructor(
    private readonly connection: Connection,
    private readonly notifier?: CommitNotifier,
  ) {
    configureMongoose();
  }

  async run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    if (this.active.getStore() !== undefined) return work(); // join: the outermost caller decides and must propagate the Err

    let result: Result<T, E>;
    let hooks: Array<() => void> = [];
    try {
      result = await this.connection.transaction(async () => {
        hooks = []; // a re-run after a transient error starts clean: hooks of the rolled back attempt are dropped
        const outcome = await this.active.run({ hooks }, work);
        if (outcome.isErr()) throw new RollbackSignal(outcome); // aborts the transaction
        return outcome;
      }, TX_OPTIONS);
    } catch (error) {
      if (error instanceof RollbackSignal) return error.failure as Result<T, E>;
      throw error; // genuine faults propagate as exceptions
    }
    for (const hook of hooks) this.runHook(hook);
    this.notifier?.notify();
    return result;
  }

  /** Pins the tenant location of the unit of work in progress to `location` on its first call; a later call with another one throws. Outside one, nothing. */
  bindLocation(location: string): void {
    const store = this.active.getStore();
    if (store === undefined) return;
    store.location ??= location;
    if (store.location !== location) throw new TenantIsolationError('A unit of work cannot span two tenant locations');
  }

  afterCommit(callback: () => void): void {
    const store = this.active.getStore();
    if (store === undefined) this.runHook(callback);
    else store.hooks.push(callback);
  }

  /**
   * The work is already committed: a callback that throws must not turn it into a reported failure nor skip the
   * callbacks after it. The fault is logged by name and safe code only (its message may echo data).
   */
  private runHook(callback: () => void): void {
    try {
      callback();
    } catch (error) {
      this.logger.error(`after_commit_callback_failed ${describeError(error)}`);
    }
  }
}
