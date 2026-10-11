import { describe, expect, it } from 'vitest';
import { assertRetryPolicy, DEFAULT_RETRY_POLICY, decideRetry, TaskOutcome } from '../scheduled-task-handler.js';
import type { RetryPolicy } from '../scheduled-task-handler.js';

const NOW = new Date('2036-06-01T12:00:00.000Z');
const at = (ms: number): Date => new Date(NOW.getTime() + ms);

describe('decideRetry', () => {
  const policy: RetryPolicy = { maxAttempts: 4, delaysMs: [60_000, 300_000, 900_000] };

  it.each([
    [1, 60_000],
    [2, 300_000],
    [3, 900_000],
  ])('retries after attempt %i with the delay of that attempt (%i ms)', (attempts, delay) => {
    expect(decideRetry(policy, attempts, NOW)).toEqual({ kind: 'RETRY', runAt: at(delay) });
  });

  it('gives up once the attempt that failed was the last one allowed', () => {
    expect(decideRetry(policy, 4, NOW)).toEqual({ kind: 'GIVE_UP' });
    expect(decideRetry(policy, 7, NOW)).toEqual({ kind: 'GIVE_UP' });
  });

  it('repeats the last delay when the policy allows more attempts than it lists delays', () => {
    expect(decideRetry({ maxAttempts: 10, delaysMs: [1000, 5000] }, 6, NOW)).toEqual({ kind: 'RETRY', runAt: at(5000) });
  });

  it('retries at once when the policy lists no delay', () => {
    expect(decideRetry({ maxAttempts: 3, delaysMs: [] }, 1, NOW)).toEqual({ kind: 'RETRY', runAt: NOW });
  });

  it('honours the instant a handler asked for (a provider Retry-After) while attempts remain', () => {
    expect(decideRetry(policy, 1, NOW, at(42_000))).toEqual({ kind: 'RETRY', runAt: at(42_000) });
    expect(decideRetry(policy, 4, NOW, at(42_000))).toEqual({ kind: 'GIVE_UP' });
  });

  it('defaults to four attempts spaced 1, 5 and 15 minutes apart (ADR-0048 §9)', () => {
    expect(DEFAULT_RETRY_POLICY).toEqual({ maxAttempts: 4, delaysMs: [60_000, 300_000, 900_000] });
  });
});

describe('assertRetryPolicy', () => {
  it.each<[string, RetryPolicy]>([
    ['no attempt at all', { maxAttempts: 0, delaysMs: [] }],
    ['a fractional number of attempts', { maxAttempts: 1.5, delaysMs: [] }],
    ['a negative delay', { maxAttempts: 2, delaysMs: [-1] }],
    ['a delay that is not a finite number', { maxAttempts: 2, delaysMs: [Number.POSITIVE_INFINITY] }],
  ])('refuses a policy with %s', (_, policy) => {
    expect(() => assertRetryPolicy(policy)).toThrow(RangeError);
  });

  it('accepts the default policy', () => {
    expect(() => assertRetryPolicy(DEFAULT_RETRY_POLICY)).not.toThrow();
  });
});

describe('TaskOutcome', () => {
  it('builds each outcome a handler can return', () => {
    expect(TaskOutcome.completed()).toEqual({ kind: 'COMPLETED' });
    expect(TaskOutcome.rescheduled(at(1000))).toEqual({ kind: 'RESCHEDULED', runAt: at(1000) });
    expect(TaskOutcome.deferred(at(2000))).toEqual({ kind: 'DEFERRED', until: at(2000) });
    expect(TaskOutcome.retry()).toEqual({ kind: 'RETRY' });
    expect(TaskOutcome.retry(at(3000))).toEqual({ kind: 'RETRY', at: at(3000) });
  });
});
