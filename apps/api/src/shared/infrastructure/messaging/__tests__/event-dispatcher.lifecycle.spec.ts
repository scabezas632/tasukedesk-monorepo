import { describe, expect, it, vi } from 'vitest';
import { CommitNotifier } from '../../persistence/commit-notifier.js';
import { EventDispatcherLifecycle } from '../event-dispatcher.lifecycle.js';
import type { InProcessEventDispatcher } from '../in-process-event-dispatcher.js';

function setup() {
  const calls: string[] = [];
  const dispatcher = {
    start: vi.fn(() => void calls.push('start')),
    nudge: vi.fn(() => void calls.push('nudge')),
    stop: vi.fn(async () => {
      await Promise.resolve();
      calls.push('stop');
    }),
  };
  const notifier = new CommitNotifier();
  const lifecycle = new EventDispatcherLifecycle(dispatcher as unknown as InProcessEventDispatcher, notifier);
  return { calls, dispatcher, notifier, lifecycle };
}

describe('EventDispatcherLifecycle', () => {
  it('does nothing until the application bootstraps', () => {
    const { dispatcher, notifier } = setup();
    notifier.notify();
    expect(dispatcher.start).not.toHaveBeenCalled();
    expect(dispatcher.nudge).not.toHaveBeenCalled();
  });

  it('starts the dispatcher on bootstrap and wakes it on every commit notification', () => {
    const { dispatcher, notifier, lifecycle } = setup();
    lifecycle.onApplicationBootstrap();
    expect(dispatcher.start).toHaveBeenCalledTimes(1);
    notifier.notify();
    notifier.notify();
    expect(dispatcher.nudge).toHaveBeenCalledTimes(2);
  });

  it('on shutdown stops listening first, then waits for the dispatcher to stop', async () => {
    const { calls, dispatcher, notifier, lifecycle } = setup();
    lifecycle.onApplicationBootstrap();
    const shutdown = lifecycle.beforeApplicationShutdown();
    notifier.notify(); // a commit while stopping must not wake the loop again
    expect(dispatcher.nudge).not.toHaveBeenCalled();
    expect(calls).toEqual(['start']); // stop() has not finished yet: shutdown awaits it
    await shutdown;
    expect(calls).toEqual(['start', 'stop']);
  });

  it('shuts down cleanly when it never bootstrapped', async () => {
    const { dispatcher, lifecycle } = setup();
    await lifecycle.beforeApplicationShutdown();
    expect(dispatcher.stop).toHaveBeenCalledTimes(1);
  });
});
