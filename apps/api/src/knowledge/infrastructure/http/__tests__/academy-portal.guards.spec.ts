import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { AcademyPortalDomainGuard, AcademyPortalPageGuard } from '../academy-portal.guards.js';

const DOMAIN = 'academia.example.com';
const contextOf = (request: object) => ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

describe('who may ask for the routes of a portal (ADR-0176 §4)', () => {
  it('only its domain has them, and only while the installation says whose it is', () => {
    const guard = (stamped = true) => new AcademyPortalDomainGuard({ stamp: () => (stamped ? Some(TEST_TENANT_ID) : None) });
    expect(guard().canActivate(contextOf({ academyDomain: DOMAIN }))).toBe(true);
    expect(() => guard().canActivate(contextOf({}))).toThrow(NotFoundException);
    expect(() => guard(false).canActivate(contextOf({ academyDomain: DOMAIN }))).toThrow(NotFoundException);
  });

  it.each([
    ['its page', { 'sec-fetch-site': 'same-origin', origin: `https://${DOMAIN}` }, true],
    ['its page, whose browser hides the origin', { 'sec-fetch-site': 'same-origin', origin: 'null' }, true],
    ['its page in an older browser', { origin: `https://${DOMAIN}` }, true],
    ['another site', { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }, false],
    ['another site of the same company', { 'sec-fetch-site': 'same-site', origin: 'https://www.example.com' }, false],
    ['another site that says that it is the page', { 'sec-fetch-site': 'cross-site', origin: `https://${DOMAIN}` }, false],
    ['an address that somebody typed', { 'sec-fetch-site': 'none' }, false],
    ['another site in an older browser', { origin: 'https://evil.example' }, false],
    ['another site in an older browser, which hides it', { origin: 'null' }, false],
    ['who says nothing', {}, false],
  ])('%s', (_, headers, allowed) => {
    const ask = () => new AcademyPortalPageGuard().canActivate(contextOf({ headers, academyDomain: DOMAIN }));
    if (allowed) expect(ask()).toBe(true);
    else expect(ask).toThrow(ForbiddenException);
  });
});
