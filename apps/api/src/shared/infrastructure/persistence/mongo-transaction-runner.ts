import { AsyncLocalStorage } from 'node:async_hooks';
import type { Connection } from 'mongoose';
import type { UnitOfWork } from '../../application/unit-of-work.js';
import type { Result } from '../../kernel/result.js';
import type { CommitNotifier } from './commit-notifier.js';
import { configureMongoose, TX_OPTIONS } from './mongo.setup.js';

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
 * - Session propagation: `connection.transaction()` stores the session in Mongoose's AsyncLocalStorage
 *   (`configureMongoose`), so model calls inside `work` use it with no session argument. Raw driver
 *   collections would not: repositories use models.
 * - Transient errors: `connection.transaction()` delegates to the driver's `withTransaction`, which re-runs
 *   the callback on `TransientTransactionError` (for example a write conflict) and retries a commit that fails
 *   with `UnknownTransactionCommitResult`, for up to 120 s. Hence `work` must be repeatable (see UnitOfWork).
 */
export class MongoTransactionRunner implements UnitOfWork {
  private readonly active = new AsyncLocalStorage<{ hooks: Array<() => void> }>();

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
    for (const hook of hooks) hook();
    this.notifier?.notify();
    return result;
  }

  afterCommit(callback: () => void): void {
    const store = this.active.getStore();
    if (store === undefined) callback();
    else store.hooks.push(callback);
  }
}
