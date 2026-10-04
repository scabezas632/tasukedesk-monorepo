import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import { InMemoryUnitOfWork } from './in-memory-unit-of-work.js';

describe('InMemoryUnitOfWork (keeps the afterCommit contract of the real one)', () => {
  afterEach(() => {
    vi.restoreAllMocks(); // a failing assertion must not leave the Logger spy installed for the next test
  });

  it('runs callbacks after the outermost Ok, in order, nested ones included', async () => {
    const uow = new InMemoryUnitOfWork();
    const calls: string[] = [];
    await uow.run(async () => {
      uow.afterCommit(() => calls.push('outer'));
      await uow.run(() => {
        uow.afterCommit(() => calls.push('inner'));
        return Promise.resolve(Ok(undefined));
      });
      calls.push('work done');
      return Ok(undefined);
    });
    expect(calls).toEqual(['work done', 'outer', 'inner']);
  });

  it('drops callbacks when the work returns Err or throws, and starts clean afterwards', async () => {
    const uow = new InMemoryUnitOfWork();
    const calls: string[] = [];
    await uow.run(() => {
      uow.afterCommit(() => calls.push('err'));
      return Promise.resolve(Err('nope'));
    });
    await uow
      .run(() => {
        uow.afterCommit(() => calls.push('throw'));
        return Promise.reject(new Error('boom'));
      })
      .catch(() => undefined);
    await uow.run(() => Promise.resolve(Ok(undefined)));
    expect(calls).toEqual([]);
  });

  it('runs a callback at once when no unit of work is active', () => {
    const calls: string[] = [];
    new InMemoryUnitOfWork().afterCommit(() => calls.push('now'));
    expect(calls).toEqual(['now']);
  });

  it('logs and swallows a throwing callback, like the Mongo runner: the work stays committed and the rest still run', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const uow = new InMemoryUnitOfWork();
    const calls: string[] = [];
    const result = await uow.run(() => {
      uow.afterCommit(() => {
        throw new Error('hook secret value');
      });
      uow.afterCommit(() => calls.push('second'));
      return Promise.resolve(Ok('committed'));
    });
    expect(result.unwrap()).toBe('committed');
    expect(calls).toEqual(['second']);
    expect(String(logged.mock.calls[0]?.[0])).toContain('after_commit_callback_failed');
    expect(String(logged.mock.calls[0]?.[0])).not.toContain('secret');

    expect(() => {
      uow.afterCommit(() => {
        throw new Error('outside');
      });
    }).not.toThrow(); // also when no unit of work is active
  });
});
