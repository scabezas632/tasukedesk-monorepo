import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SystemClock } from '../system-clock.js';

describe('SystemClock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-04T05:06:07.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the current instant as a fresh Date each call', () => {
    const clock = new SystemClock();
    const first = clock.now();
    expect(first.toISOString()).toBe('2026-03-04T05:06:07.000Z');
    first.setFullYear(1999);
    expect(clock.now().toISOString()).toBe('2026-03-04T05:06:07.000Z');
  });
});
