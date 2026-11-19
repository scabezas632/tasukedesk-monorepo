import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { VisiblePoller } from '../visible-poller.js';

const setVisibility = (state: 'visible' | 'hidden'): void => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

/** A host as Lit gives one to its controllers: it connects and disconnects them. */
function aHost() {
  const controllers: ReactiveController[] = [];
  const host = {
    addController: (controller: ReactiveController) => controllers.push(controller),
    removeController: () => undefined,
    requestUpdate: () => undefined,
    updateComplete: Promise.resolve(true),
  } as unknown as ReactiveControllerHost;
  return {
    host,
    connect: () => controllers.forEach((controller) => controller.hostConnected?.()),
    disconnect: () => controllers.forEach((controller) => controller.hostDisconnected?.()),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
});
afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

describe('polling while the page is visible', () => {
  it('calls back every interval while its host is on the page, and stops when it leaves', async () => {
    const { host, connect, disconnect } = aHost();
    const callback = vi.fn(() => Promise.resolve());
    new VisiblePoller(host, callback, 10_000);
    connect();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(callback).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(callback).toHaveBeenCalledTimes(3);
    disconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    setVisibility('hidden');
    setVisibility('visible');
    expect(callback).toHaveBeenCalledTimes(3);
  });

  it('pauses while the page is hidden, and catches up at once when it is shown after a whole interval', async () => {
    const { host, connect, disconnect } = aHost();
    const callback = vi.fn(() => Promise.resolve());
    new VisiblePoller(host, callback, 10_000);
    connect();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(callback).not.toHaveBeenCalled();
    setVisibility('visible');
    expect(callback).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(callback).toHaveBeenCalledTimes(2);
    disconnect();
  });

  it('does not catch up when the page was hidden for less than an interval', async () => {
    const { host, connect, disconnect } = aHost();
    const callback = vi.fn(() => Promise.resolve());
    new VisiblePoller(host, callback, 10_000);
    connect();
    await vi.advanceTimersByTimeAsync(3_000);
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(4_000);
    setVisibility('visible');
    expect(callback).not.toHaveBeenCalled();
    disconnect();
  });

  it('does not start on a page that is hidden when its host connects', async () => {
    setVisibility('hidden');
    const { host, connect, disconnect } = aHost();
    const callback = vi.fn(() => Promise.resolve());
    new VisiblePoller(host, callback, 10_000);
    connect();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(callback).not.toHaveBeenCalled();
    disconnect();
  });

  it('never overlaps: a tick while the last call is still on its way is skipped', async () => {
    const { host, connect, disconnect } = aHost();
    let release: () => void = () => undefined;
    const callback = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    new VisiblePoller(host, callback, 10_000);
    connect();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(callback).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(callback).toHaveBeenCalledTimes(2);
    disconnect();
  });
});
