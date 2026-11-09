import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import type { RateLimiter } from '../../application/rate-limiter.js';

/** A limiter of `limit` requests per window of `windowSeconds`, over the given clock. */
export type MakeRateLimiter = (clock: FakeClock, options: { readonly limit: number; readonly windowSeconds: number }) => Promise<RateLimiter>;

/** The suite every `RateLimiter` adapter passes: the one of this process and the one shared by the replicas (ADR-0103 §8). */
export function rateLimiterContract(make: MakeRateLimiter): void {
  let clock: FakeClock;
  let limiter: RateLimiter;
  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-11-08T12:00:00.000Z'));
    limiter = await make(clock, { limit: 3, windowSeconds: 60 });
  });

  describe('RateLimiter contract', () => {
    it('lets a client make `limit` requests in a window and refuses the next, saying how long to wait (rounded up, never 0)', async () => {
      for (let request = 0; request < 3; request += 1) expect(await limiter.consume('a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
      clock.advance({ milliseconds: 20_500 });
      expect(await limiter.consume('a')).toEqual({ allowed: false, retryAfterSeconds: 40 });
      clock.advance({ milliseconds: 39_400 });
      expect(await limiter.consume('a')).toEqual({ allowed: false, retryAfterSeconds: 1 });
    });

    it('opens a new window when the old one is over, and refused requests do not extend it', async () => {
      for (let request = 0; request < 4; request += 1) await limiter.consume('a');
      clock.advance({ seconds: 59 });
      expect((await limiter.consume('a')).allowed).toBe(false);
      clock.advance({ seconds: 1 });
      expect(await limiter.consume('a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    });

    it('counts each client on its own', async () => {
      for (let request = 0; request < 3; request += 1) await limiter.consume('a');
      expect((await limiter.consume('a')).allowed).toBe(false);
      expect((await limiter.consume('b')).allowed).toBe(true);
    });

    it('gives back one unit of the current window, never below zero, and nothing for a window that is over', async () => {
      for (let request = 0; request < 3; request += 1) await limiter.consume('a');
      await limiter.refund('a');
      expect((await limiter.consume('a')).allowed).toBe(true);
      expect((await limiter.consume('a')).allowed).toBe(false);
      await limiter.refund('nobody');
      await limiter.consume('c');
      for (let refund = 0; refund < 3; refund += 1) await limiter.refund('c');
      for (let request = 0; request < 3; request += 1) expect((await limiter.consume('c')).allowed).toBe(true);
      expect((await limiter.consume('c')).allowed).toBe(false);
    });

    it('lets exactly `limit` of a concurrent burst through', async () => {
      const outcomes = await Promise.all(Array.from({ length: 12 }, () => limiter.consume('burst')));
      expect(outcomes.filter((outcome) => outcome.allowed)).toHaveLength(3);
    });
  });
}
