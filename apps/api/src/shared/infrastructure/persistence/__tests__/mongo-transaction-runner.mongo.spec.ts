import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { ConcurrencyError } from '../../../kernel/domain-error.js';
import { Err, Ok } from '../../../kernel/result.js';
import type { Result } from '../../../kernel/result.js';
import { CommitNotifier } from '../commit-notifier.js';
import { MongoTransactionRunner } from '../mongo-transaction-runner.js';

interface ProbeDoc {
  _id: string;
  n: number;
}

describe('MongoTransactionRunner', () => {
  let db: TestDatabase;
  let probes: Model<ProbeDoc>;
  let notifier: CommitNotifier;
  let runner: MongoTransactionRunner;
  const committed = vi.fn();

  beforeAll(async () => {
    db = await openTestDatabase();
    probes = db.connection.model<ProbeDoc>('Probe', new Schema<ProbeDoc>({ _id: String, n: Number }, { versionKey: false }));
    await probes.init();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await probes.deleteMany({});
    committed.mockClear();
    notifier = new CommitNotifier();
    notifier.subscribe(committed);
    runner = new MongoTransactionRunner(db.connection, notifier);
  });

  const stored = async (): Promise<string[]> => (await probes.find().lean()).map((p) => p._id).sort();
  const add = (id: string, n = 1) => probes.create([{ _id: id, n }]);

  it('commits the writes of an Ok result and returns it', async () => {
    const result = await runner.run(async () => {
      await add('a');
      return Ok('done');
    });
    expect(result.unwrap()).toBe('done');
    expect(await stored()).toEqual(['a']);
  });

  it('rolls back every write when the work returns Err, and returns that same Err', async () => {
    const failure = new ConcurrencyError('Probe', 'a');
    const result = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
      await add('a');
      await add('b');
      return Err(failure);
    });
    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toBe(failure);
    expect(await stored()).toEqual([]);
  });

  it('rolls back and rethrows the original fault when the work throws', async () => {
    const fault = new Error('boom');
    await expect(
      runner.run(async () => {
        await add('a');
        throw fault;
      }),
    ).rejects.toBe(fault);
    expect(await stored()).toEqual([]);
  });

  it('joins an enclosing transaction instead of nesting', async () => {
    const outer = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
      await add('outer');
      const inner = await runner.run(async () => {
        await add('inner');
        return Ok(undefined);
      });
      expect(inner.isOk()).toBe(true);
      return Err(new ConcurrencyError('Probe', 'x')); // the outermost caller decides: everything rolls back
    });
    expect(outer.isErr()).toBe(true);
    expect(await stored()).toEqual([]);
  });

  it('rolls back the whole transaction when a joined call returns Err and the outer work propagates it', async () => {
    const outer = await runner.run(async (): Promise<Result<void, ConcurrencyError>> => {
      await add('outer');
      const inner = await runner.run((): Promise<Result<void, ConcurrencyError>> => Promise.resolve(Err(new ConcurrencyError('Probe', 'i'))));
      if (inner.isErr()) return inner;
      return Ok(undefined);
    });
    expect(outer.isErr()).toBe(true);
    expect(await stored()).toEqual([]);
  });

  it('commits a joined call together with the outer work', async () => {
    await runner.run(async () => {
      await add('outer');
      await runner.run(async () => {
        await add('inner');
        return Ok(undefined);
      });
      return Ok(undefined);
    });
    expect(await stored()).toEqual(['inner', 'outer']);
  });

  it('makes writes outside the callback independent of the transaction (no ambient session leaks out)', async () => {
    await runner.run(() => Promise.resolve(Ok(undefined)));
    await add('after');
    expect(await stored()).toEqual(['after']);
  });

  it('notifies once after the outermost commit only', async () => {
    await runner.run(async () => {
      await runner.run(() => Promise.resolve(Ok(undefined)));
      expect(committed).not.toHaveBeenCalled();
      return Ok(undefined);
    });
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the work returns Err or throws', async () => {
    await runner.run(() => Promise.resolve(Err(new ConcurrencyError('Probe', 'a'))));
    await runner.run(() => Promise.reject(new Error('boom'))).catch(() => undefined);
    expect(committed).not.toHaveBeenCalled();
  });

  describe('afterCommit', () => {
    it('runs a callback registered in joined work only after the outermost commit', async () => {
      const calls: string[] = [];
      await runner.run(async () => {
        await runner.run(() => {
          runner.afterCommit(() => calls.push('hook'));
          return Promise.resolve(Ok(undefined));
        });
        calls.push('outer done');
        return Ok(undefined);
      });
      expect(calls).toEqual(['outer done', 'hook']);
    });

    it('drops the callbacks when the work returns Err or throws', async () => {
      const hook = vi.fn();
      await runner.run(() => {
        runner.afterCommit(hook);
        return Promise.resolve(Err(new ConcurrencyError('Probe', 'a')));
      });
      await runner
        .run(() => {
          runner.afterCommit(hook);
          return Promise.reject(new Error('boom'));
        })
        .catch(() => undefined);
      expect(hook).not.toHaveBeenCalled();
    });

    it('runs a callback at once when there is no unit of work', () => {
      const hook = vi.fn();
      runner.afterCommit(hook);
      expect(hook).toHaveBeenCalledTimes(1);
    });
  });

  it('still reports the commit when a notification listener fails', async () => {
    notifier.subscribe(() => {
      throw new Error('listener failed');
    });
    const result = await runner.run(() => Promise.resolve(Ok('ok')));
    expect(result.unwrap()).toBe('ok');
  });

  it('retries the work when the transaction fails with a transient error (write conflict)', async () => {
    await probes.create([{ _id: 'counter', n: 0 }]);
    let bAttempts = 0;
    const increment = () => probes.updateOne({ _id: 'counter' }, { $inc: { n: 1 } });

    let aWrote!: () => void;
    const aHasWritten = new Promise<void>((resolve) => (aWrote = resolve));
    let bWasRerun!: () => void;
    const bRerun = new Promise<void>((resolve) => (bWasRerun = resolve));

    // A holds an uncommitted write on the document until B has hit the conflict and been re-run once.
    const a = runner.run(async () => {
      await increment();
      aWrote();
      // Signal, not polling. The race only bounds the wait if the driver never re-runs B, so that failure is
      // reported by the assertion below within seconds instead of at the test timeout.
      let giveUp: NodeJS.Timeout | undefined;
      await Promise.race([bRerun, new Promise((resolve) => (giveUp = setTimeout(resolve, 10_000)))]);
      clearTimeout(giveUp);
      return Ok(undefined);
    });
    await aHasWritten;
    const b = runner.run(async () => {
      bAttempts += 1;
      if (bAttempts === 2) bWasRerun();
      await increment();
      return Ok(undefined);
    });

    await Promise.all([a, b]);
    expect(bAttempts).toBeGreaterThanOrEqual(2); // B was re-run by the driver after WriteConflict
    expect((await probes.findById('counter').lean())?.n).toBe(2); // and nothing was lost or applied twice
  });
});
