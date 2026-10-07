import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryRateLimiter } from '../in-memory-rate-limiter.js';

describe('InMemoryRateLimiter (a fixed window per client, kept in this process)', () => {
  const make = (options: { limit?: number; windowSeconds?: number; maxKeys?: number } = {}) => {
    const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    return { clock, limiter: new InMemoryRateLimiter(clock, { limit: 3, windowSeconds: 60, maxKeys: 1000, ...options }) };
  };

  it('lets a client make `limit` requests in a window and refuses the next, saying how long to wait', async () => {
    const { limiter, clock } = make();
    for (let i = 0; i < 3; i += 1) expect(await limiter.consume('client-a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    clock.advance({ seconds: 20 });
    expect(await limiter.consume('client-a')).toEqual({ allowed: false, retryAfterSeconds: 40 }); // what is left of the window, never 0
  });

  it('rounds the wait up to a whole second and never says 0 for a refusal', async () => {
    const { limiter, clock } = make({ limit: 1, windowSeconds: 10 });
    await limiter.consume('a');
    clock.advance({ milliseconds: 9_999 });
    expect(await limiter.consume('a')).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it('opens a new window when the old one is over, and the client starts again', async () => {
    const { limiter, clock } = make();
    for (let i = 0; i < 4; i += 1) await limiter.consume('a');
    clock.advance({ seconds: 60 }); // the window is [start, start + 60 s): at its end it is over
    expect(await limiter.consume('a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    for (let i = 0; i < 2; i += 1) await limiter.consume('a');
    expect((await limiter.consume('a')).allowed).toBe(false);
  });

  it('does not extend the window of a client that keeps knocking: refused requests count for nothing', async () => {
    const { limiter, clock } = make({ limit: 1, windowSeconds: 60 });
    await limiter.consume('a');
    for (let second = 0; second < 59; second += 1) {
      clock.advance({ seconds: 1 });
      expect((await limiter.consume('a')).allowed).toBe(false);
    }
    clock.advance({ seconds: 1 });
    expect((await limiter.consume('a')).allowed).toBe(true); // the 60 seconds were counted from the FIRST request
  });

  it('counts each client on its own', async () => {
    const { limiter } = make({ limit: 1 });
    expect((await limiter.consume('a')).allowed).toBe(true);
    expect((await limiter.consume('b')).allowed).toBe(true);
    expect((await limiter.consume('a')).allowed).toBe(false);
    expect((await limiter.consume('b')).allowed).toBe(false);
  });

  // `refund` gives back the unit a request consumed up front, for a brake that spends one unit per attempt and returns it when the attempt turns out to be a good one.
  describe('refund', () => {
    it('gives back one unit of the current window, so a good request does not use up the allowance', async () => {
      const { limiter } = make({ limit: 2 });
      for (let i = 0; i < 10; i += 1) {
        expect((await limiter.consume('a')).allowed).toBe(true);
        await limiter.refund('a');
      }
      expect((await limiter.consume('a')).allowed).toBe(true);
      expect((await limiter.consume('a')).allowed).toBe(true);
      expect((await limiter.consume('a')).allowed).toBe(false);
    });

    it('does not move the end of the window, and never goes below zero', async () => {
      const { limiter, clock } = make({ limit: 1, windowSeconds: 60 });
      await limiter.consume('a');
      clock.advance({ seconds: 20 });
      await limiter.refund('a');
      await limiter.refund('a'); // more refunds than consumptions: nothing is owed
      expect((await limiter.consume('a')).allowed).toBe(true);
      expect(await limiter.consume('a')).toEqual({ allowed: false, retryAfterSeconds: 40 });
    });

    it('ignores a client that is not being counted or whose window is over: nothing is kept for it', async () => {
      const { limiter, clock } = make({ limit: 1 });
      await limiter.refund('nobody');
      expect(limiter.size).toBe(0);
      await limiter.consume('a');
      clock.advance({ seconds: 60 });
      await limiter.refund('a'); // the unit belonged to a window that is gone
      expect((await limiter.consume('a')).allowed).toBe(true);
      expect((await limiter.consume('a')).allowed).toBe(false);
    });
  });

  // The decision and the count are one step: a burst of requests that start before any of them is answered cannot get past the limit.
  it('lets exactly `limit` of a concurrent burst through', async () => {
    const { limiter } = make({ limit: 5 });
    const decisions = await Promise.all(Array.from({ length: 50 }, () => limiter.consume('a')));
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(5);
  });

  // Anyone can come from a new address, so the table of clients is bounded: an attacker that sends from many addresses cannot make the process grow without end.
  describe('memory', () => {
    it('drops the clients whose window is over before it makes room by forgetting a live one', async () => {
      const { limiter, clock } = make({ limit: 1, maxKeys: 3 });
      for (const key of ['a', 'b', 'c']) await limiter.consume(key);
      clock.advance({ seconds: 61 }); // all three windows are over
      await limiter.consume('d'); // the table is full: the dead ones go, nobody alive is evicted
      expect(limiter.size).toBe(1);
    });

    it('never holds more clients than the bound, forgetting the oldest live one when all are alive', async () => {
      const { limiter } = make({ limit: 1, maxKeys: 3 });
      for (const key of ['a', 'b', 'c', 'd', 'e']) await limiter.consume(key);
      expect(limiter.size).toBe(3);
      expect((await limiter.consume('e')).allowed).toBe(false); // the newest is still counted
      expect((await limiter.consume('a')).allowed).toBe(true); // the oldest was forgotten: a limiter that is flooded forgets, it does not grow (documented)
    });
  });

  it.each([
    ['a limit of zero', { limit: 0 }],
    ['a negative window', { windowSeconds: -1 }],
    ['a window that is not a whole number of seconds', { windowSeconds: 1.5 }],
    ['no room for a client', { maxKeys: 0 }],
  ])('refuses %s at construction: a limiter that cannot work is a boot failure, not a silent open door', (_, options) => {
    expect(() => make(options)).toThrow(RangeError);
  });
});
