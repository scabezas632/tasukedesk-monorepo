import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { RateLimitedError } from '../../../../identity/domain/identity.errors.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { InMemoryRateLimiter } from '../../../../shared/infrastructure/in-memory-rate-limiter.js';
import type { RateLimiter } from '../../../../shared/application/rate-limiter.js';
import { WidgetAppearanceAddressGuard } from '../widget-appearance-address.guard.js';
import { WidgetLogoAddressGuard } from '../widget-logo-address.guard.js';

const requestFrom = (ip: string): ExecutionContext => ({ switchToHttp: () => ({ getRequest: () => ({ ip }) }) }) as unknown as ExecutionContext;
const LIMIT = 3;

/**
 * ADR-0107 §18, §21: the flood guards of the two public widget routes (the T5 review asked for the refusal path to be proved). Each counts per address group, answers
 * a 429 `RATE_LIMITED` with `Retry-After` past its limit, and logs a constant line that says nothing about the client.
 */
describe.each([
  ['WidgetAppearanceAddressGuard', (limiter: RateLimiter) => new WidgetAppearanceAddressGuard(limiter), 'widget_appearance_rate_limited scope=address'],
  ['WidgetLogoAddressGuard', (limiter: RateLimiter) => new WidgetLogoAddressGuard(limiter), 'widget_logo_rate_limited scope=address'],
])('%s', (_, make, event) => {
  const clock = new FakeClock(new Date('2026-11-10T12:00:00.000Z'));
  const guard = () => make(new InMemoryRateLimiter(clock, { limit: LIMIT, windowSeconds: 60, maxKeys: 100 }));
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lets the limit through and answers the next request a 429 RATE_LIMITED with Retry-After, logging a constant line', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const subject = guard();
    for (let i = 0; i < LIMIT; i += 1) expect(await subject.canActivate(requestFrom('203.0.113.7'))).toBe(true);
    const refused = await subject.canActivate(requestFrom('203.0.113.7')).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(DomainProblemException);
    const problem = refused as DomainProblemException;
    expect(problem.domainError).toBeInstanceOf(RateLimitedError);
    expect(problem.headers).toEqual({ 'Retry-After': '60' });
    expect(warn.mock.calls).toEqual([[event]]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('203.0.113');
  });

  it('keys by address group: an IPv4-mapped address is its IPv4, an IPv6 address counts by its /64, another group keeps its own budget', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const subject = guard();
    for (const ip of ['198.51.100.1', '::ffff:198.51.100.1', '198.51.100.1']) expect(await subject.canActivate(requestFrom(ip))).toBe(true);
    await expect(subject.canActivate(requestFrom('::ffff:198.51.100.1'))).rejects.toBeInstanceOf(DomainProblemException);
    for (let i = 0; i < LIMIT; i += 1) expect(await subject.canActivate(requestFrom(`2001:db8:1:2::${i + 1}`))).toBe(true);
    await expect(subject.canActivate(requestFrom('2001:db8:1:2:ffff::9'))).rejects.toBeInstanceOf(DomainProblemException);
    expect(await subject.canActivate(requestFrom('2001:db8:1:3::1'))).toBe(true);
    expect(await subject.canActivate(requestFrom('198.51.100.2'))).toBe(true);
  });

  it('lets the address through again once its window has passed', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const subject = guard();
    for (let i = 0; i < LIMIT; i += 1) await subject.canActivate(requestFrom('203.0.113.9'));
    await expect(subject.canActivate(requestFrom('203.0.113.9'))).rejects.toBeInstanceOf(DomainProblemException);
    clock.advance({ seconds: 60 });
    expect(await subject.canActivate(requestFrom('203.0.113.9'))).toBe(true);
  });
});
