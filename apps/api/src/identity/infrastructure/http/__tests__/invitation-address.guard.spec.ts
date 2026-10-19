import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryRateLimiter } from '../../../../shared/infrastructure/in-memory-rate-limiter.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../../domain/identity.errors.js';
import { INVITATION_RATE_LIMIT } from '../../../agent-invitation.providers.js';
import { InvitationAddressGuard } from '../invitation-address.guard.js';

const requestOf = (body: unknown, ip = '203.0.113.7'): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => ({ ip, body }) }) }) as unknown as ExecutionContext;

describe('InvitationAddressGuard (ADR-0069 §8: the starts that bring an invitation, per address)', () => {
  const make = () => new InvitationAddressGuard(new InMemoryRateLimiter(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), INVITATION_RATE_LIMIT));

  it('lets ten starts with an invitation through from one address every 15 minutes, right or wrong, and answers the eleventh a 429 with Retry-After', async () => {
    expect(INVITATION_RATE_LIMIT).toMatchObject({ limit: 10, windowSeconds: 900 });
    const guard = make();
    for (let i = 0; i < 10; i += 1) expect(await guard.canActivate(requestOf({ invitation: `value-${i}` }))).toBe(true);
    const refused = await guard.canActivate(requestOf({ invitation: 'value-10' })).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(DomainProblemException);
    const problem = refused as DomainProblemException;
    expect(problem.domainError).toBeInstanceOf(RateLimitedError);
    expect(Number(problem.headers['Retry-After'])).toBeGreaterThan(0);
  });

  it('spends nothing for a start without an invitation', async () => {
    const guard = make();
    for (let i = 0; i < 20; i += 1) expect(await guard.canActivate(requestOf({ provider: 'acme-entra', setupCode: 'ABC' }))).toBe(true);
    expect(await guard.canActivate(requestOf(undefined))).toBe(true);
  });

  it('counts an IPv6 address by its /64', async () => {
    const guard = make();
    for (let i = 0; i < 10; i += 1) expect(await guard.canActivate(requestOf({ invitation: 'x' }, `2001:db8:1:2::${i + 1}`))).toBe(true);
    await expect(guard.canActivate(requestOf({ invitation: 'x' }, '2001:db8:1:2:ffff::9'))).rejects.toBeInstanceOf(DomainProblemException);
    expect(await guard.canActivate(requestOf({ invitation: 'x' }, '2001:db8:1:3::1'))).toBe(true);
  });
});
