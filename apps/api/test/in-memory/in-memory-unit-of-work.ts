import type { UnitOfWork } from '../../src/shared/application/unit-of-work.js';
import type { Result } from '../../src/shared/kernel/result.js';

/**
 * The in-memory fakes have no transaction to roll back: failing tests assert on what the fakes recorded.
 * `afterCommit` keeps the real contract: callbacks wait for the outermost Ok and are dropped on Err or a throw.
 */
export class InMemoryUnitOfWork implements UnitOfWork {
  private depth = 0;
  private hooks: Array<() => void> = [];

  async run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    if (this.depth > 0) return work();
    this.depth = 1;
    this.hooks = [];
    try {
      const result = await work();
      if (result.isOk()) for (const hook of this.hooks) hook();
      return result;
    } finally {
      this.depth = 0;
      this.hooks = [];
    }
  }

  afterCommit(callback: () => void): void {
    if (this.depth === 0) callback();
    else this.hooks.push(callback);
  }
}
