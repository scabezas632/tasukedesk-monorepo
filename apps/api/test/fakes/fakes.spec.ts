import { describe, expect, it } from 'vitest';
import { FakeClock } from './fake-clock.js';
import { FakeIdGenerator } from './fake-id-generator.js';

describe('FakeClock', () => {
  it('returns the configured instant and does not move by itself', () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('advances explicitly', () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
    clock.advance({ minutes: 1, seconds: 30 });
    expect(clock.now().toISOString()).toBe('2026-01-01T00:01:30.000Z');
    clock.advance({ milliseconds: 5 });
    expect(clock.now().toISOString()).toBe('2026-01-01T00:01:30.005Z');
  });

  it('returns a copy so callers cannot mutate the clock', () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
    clock.now().setFullYear(1999);
    expect(clock.now().getUTCFullYear()).toBe(2026);
  });
});

describe('FakeIdGenerator', () => {
  it('generates deterministic sequential UUID-shaped ids', () => {
    const ids = new FakeIdGenerator();
    expect(ids.next()).toBe('00000000-0000-7000-8000-000000000001');
    expect(ids.next()).toBe('00000000-0000-7000-8000-000000000002');
  });
});
