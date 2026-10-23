import { describe, expect, it } from 'vitest';
import { TaskOutcome } from '../../../application/scheduled-task-handler.js';
import type { ScheduledTaskHandler } from '../../../application/scheduled-task-handler.js';
import { DuplicateTaskHandlerError, ScheduledTaskHandlerRegistry, TaskRegistrySealedError } from '../scheduled-task-handler-registry.js';

const handler = (type: string, overrides: Partial<ScheduledTaskHandler> = {}): ScheduledTaskHandler => ({ type, handle: () => Promise.resolve(TaskOutcome.completed()), ...overrides });

describe('ScheduledTaskHandlerRegistry', () => {
  it('finds the handler of a type, and none for a type nobody registered', () => {
    const registry = new ScheduledTaskHandlerRegistry();
    const ping = handler('test.ping');
    registry.register(ping);

    expect(registry.handlerFor('test.ping')).toBe(ping);
    expect(registry.handlerFor('test.pong')).toBeUndefined();
  });

  it('refuses a second handler for the same type: one type, one owner', () => {
    const registry = new ScheduledTaskHandlerRegistry();
    registry.register(handler('test.ping'));

    expect(() => registry.register(handler('test.ping'))).toThrow(DuplicateTaskHandlerError);
  });

  it('refuses a registration after the runner started, so no handler silently misses its tasks', () => {
    const registry = new ScheduledTaskHandlerRegistry();
    registry.seal();

    expect(() => registry.register(handler('test.ping'))).toThrow(TaskRegistrySealedError);
  });

  it('tells the cap of each type that declares one (ADR-0079 §9)', () => {
    const registry = new ScheduledTaskHandlerRegistry();
    registry.register(handler('test.ping', { concurrency: 1 }));
    registry.register(handler('test.pong'));

    expect(registry.concurrencyLimits()).toEqual(new Map([['test.ping', 1]]));
  });

  it.each<[string, ScheduledTaskHandler]>([
    ['a type that is not a dotted kebab name', handler('Ping')],
    ['a retry policy that allows no attempt', handler('test.ping', { retry: { maxAttempts: 0, delaysMs: [] } })],
    ['a concurrency cap of zero', handler('test.ping', { concurrency: 0 })],
    ['a concurrency cap that is not a whole number', handler('test.ping', { concurrency: 1.5 })],
  ])('refuses %s', (_, bad) => {
    expect(() => new ScheduledTaskHandlerRegistry().register(bad)).toThrow(RangeError);
  });
});
