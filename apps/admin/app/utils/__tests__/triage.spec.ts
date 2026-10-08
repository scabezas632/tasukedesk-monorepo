import { describe, expect, it } from 'vitest';
import { RESTORE_WINDOW_DAYS, bandTone, restoreDeadline, waitSince } from '../triage';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

describe('the tone of the triage band', () => {
  it.each([
    ['URGENT', 'urgent'],
    ['HIGH', 'high'],
    ['NORMAL', 'normal'],
    ['LOW', 'low'],
  ] as const)('reads %s as %s', (priority, tone) => {
    expect(bandTone(priority)).toBe(tone);
  });
});

describe('the waiting time of a band', () => {
  it('counts whole minutes under an hour', () => {
    expect(waitSince(minutesAgo(12), NOW)).toEqual({ unit: 'minute', count: 12 });
    expect(waitSince(minutesAgo(59.9), NOW)).toEqual({ unit: 'minute', count: 59 });
  });

  it('counts whole hours up to a day', () => {
    expect(waitSince(minutesAgo(60), NOW)).toEqual({ unit: 'hour', count: 1 });
    expect(waitSince(minutesAgo(23 * 60 + 59), NOW)).toEqual({ unit: 'hour', count: 23 });
  });

  it('counts whole days from a day on', () => {
    expect(waitSince(minutesAgo(24 * 60), NOW)).toEqual({ unit: 'day', count: 1 });
    expect(waitSince(minutesAgo(10 * 24 * 60 + 5), NOW)).toEqual({ unit: 'day', count: 10 });
  });

  it('reads a moment that is not past yet (clock skew) as zero minutes, never negative', () => {
    expect(waitSince(minutesAgo(-5), NOW)).toEqual({ unit: 'minute', count: 0 });
  });

  it('reads a date it cannot parse as zero minutes', () => {
    expect(waitSince('not a date', NOW)).toEqual({ unit: 'minute', count: 0 });
  });
});

describe('the restore deadline of a discarded ticket', () => {
  it('is 30 days after the discard (ADR-0024)', () => {
    expect(RESTORE_WINDOW_DAYS).toBe(30);
    expect(restoreDeadline('2026-09-01T10:00:00.000Z', NOW)).toEqual({ deadline: '2026-10-01T10:00:00.000Z', expired: true });
  });

  it('is still open until the deadline, the exact instant included', () => {
    expect(restoreDeadline('2026-09-20T10:00:00.000Z', NOW)).toEqual({ deadline: '2026-10-20T10:00:00.000Z', expired: false });
    expect(restoreDeadline('2026-09-08T12:00:00.000Z', NOW).expired).toBe(false);
  });

  it('is no deadline, and not expired, when the discard date cannot be read', () => {
    expect(restoreDeadline('not a date', NOW)).toEqual({ deadline: undefined, expired: false });
  });
});
