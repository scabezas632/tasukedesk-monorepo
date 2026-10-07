import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryRateLimiter } from '../../../../shared/infrastructure/in-memory-rate-limiter.js';
import { ExchangeAddressBrake } from '../exchange-address-brake.js';

describe('ExchangeAddressBrake (one unit per attempt, spent up front and given back when a token was issued)', () => {
  const make = (limit = 5) => {
    const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    return new ExchangeAddressBrake(new InMemoryRateLimiter(clock, { limit, windowSeconds: 60, maxKeys: 100 }));
  };

  it('lets exactly `limit` of a concurrent burst from one address through: the decision and the count are one step', async () => {
    const brake = make(5);
    const decisions = await Promise.all(Array.from({ length: 100 }, () => brake.admit('203.0.113.7')));
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(5);
  });

  it('counts every attempt that is not refunded, so only the caller that proves success keeps its unit', async () => {
    const brake = make(2);
    expect((await brake.admit('203.0.113.7')).allowed).toBe(true);
    expect((await brake.admit('203.0.113.7')).allowed).toBe(true);
    expect((await brake.admit('203.0.113.7')).allowed).toBe(false);
  });

  it('gives the unit back on a success: any number of logins from one address in sequence never meet the limit', async () => {
    const brake = make(2);
    for (let i = 0; i < 20; i += 1) {
      expect((await brake.admit('203.0.113.7')).allowed).toBe(true);
      await brake.refund('203.0.113.7');
    }
  });

  it('counts an IPv6 address by its /64, the same group on admit and on refund', async () => {
    const brake = make(1);
    expect((await brake.admit('2001:db8:1:2::1')).allowed).toBe(true);
    expect((await brake.admit('2001:db8:1:2:ffff::9')).allowed).toBe(false); // the same /64
    await brake.refund('2001:db8:1:2:abcd::1');
    expect((await brake.admit('2001:db8:1:2::5')).allowed).toBe(true);
  });
});
