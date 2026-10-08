// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPolling } from '../usePolling';

const setVisibility = (state: 'visible' | 'hidden'): void => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
});
afterEach(() => vi.useRealTimers());

describe('polling while the panel is on screen', () => {
  it('calls back every interval', () => {
    const callback = vi.fn();
    const stop = startPolling(callback, 30_000);
    vi.advanceTimersByTime(29_999);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(callback).toHaveBeenCalledTimes(3);
    stop();
  });

  it('pauses while the tab is hidden', () => {
    const callback = vi.fn();
    const stop = startPolling(callback, 30_000);
    setVisibility('hidden');
    vi.advanceTimersByTime(120_000);
    expect(callback).not.toHaveBeenCalled();
    stop();
  });

  it('catches up at once when the tab comes back after a full interval, and not before', () => {
    const callback = vi.fn();
    const stop = startPolling(callback, 30_000);
    setVisibility('hidden');
    vi.advanceTimersByTime(10_000);
    setVisibility('visible');
    expect(callback).not.toHaveBeenCalled();
    setVisibility('hidden');
    vi.advanceTimersByTime(60_000);
    setVisibility('visible');
    expect(callback).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops for good when asked', () => {
    const callback = vi.fn();
    startPolling(callback, 30_000)();
    setVisibility('hidden');
    setVisibility('visible');
    vi.advanceTimersByTime(120_000);
    expect(callback).not.toHaveBeenCalled();
  });
});
