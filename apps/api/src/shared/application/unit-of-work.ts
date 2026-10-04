import type { Result } from '../kernel/result.js';

/** Application port. Implemented over a Mongo transaction (`MongoTransactionRunner`); faked in use case tests. */
export interface UnitOfWork {
  /**
   * One transaction: repositories (and the scheduler) called inside `work` join it. Commits when `work`
   * returns Ok, rolls back when it returns Err or throws, and returns the Result.
   *
   * `work` may run more than once: the driver re-runs it when the transaction fails with a transient error,
   * so it must not have side effects other than writes that join the transaction.
   */
  run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>>;

  /**
   * Runs `callback` once the OUTERMOST unit of work has committed; at once when none is active. Callbacks of
   * work that returned Err, threw, or was re-run after a transient error are dropped. A callback should not throw (it only
   * updates in-memory state, such as acknowledging events); if it does, the fault is logged and swallowed: the
   * work is already committed and the remaining callbacks still run.
   */
  afterCommit(callback: () => void): void;
}
