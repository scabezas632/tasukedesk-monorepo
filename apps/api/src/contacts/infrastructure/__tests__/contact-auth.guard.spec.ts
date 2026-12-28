import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { PortalSessions } from '../../application/portal-sessions.js';
import type { ResolveContact, ResolveContactError, ResolvedContact } from '../../application/resolve-contact.js';
import type { CustomerIdentityLookup } from '../../application/ports/customer-identity.lookup.js';
import type { CustomerIdentityConfig, CustomerTokenClaims, CustomerTokenVerifier } from '../../application/ports/customer-token.verifier.js';
import { ContactAlreadyExistsError, InvalidContactDataError } from '../../domain/contact.errors.js';
import { CustomerAuthenticationFailedError } from '../../domain/customer-authentication.errors.js';
import { AllowsPortalSession, CONTACT_ACTOR_KEY, ContactAuthGuard, CUSTOMER_TOKEN_DATA_KEY, customerTokenDataOf } from '../http/contact-auth.guard.js';
import type { ContactActor } from '../http/contact-auth.guard.js';
import { OTHER_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GROUP = '00000000-0000-7000-8000-0000000000ee';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const SECRET_EMAIL = 'canary-guard@example.test';
const SECRET_NAME = 'Canary Guard';
const SECRET_USER = 'canary-guard-user';

const claims: CustomerTokenClaims = { externalUserId: SECRET_USER, email: SECRET_EMAIL, displayName: SECRET_NAME, companyScope: false };

describe('ContactAuthGuard (golden rules 3, 9, 10; ADR-0023): the paths after the token is verified', () => {
  let outcome: Result<ResolvedContact, ResolveContactError>;
  let lines: string[];
  const request: { headers: Record<string, string>; tasukeContact?: ContactActor } = { headers: {} };
  let lookups = 0;
  let groupLookups = 0;
  let groupConfig: CustomerIdentityConfig | null = { owner: { groupId: GROUP }, issuer: 'https://auth.portal.example.com', jwksUri: 'https://auth.portal.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] };
  const verified: CustomerIdentityConfig[] = [];
  // The tenant comes with the product: the lookup resolved it through the global directory (ADR-0030 §3).
  const lookup: CustomerIdentityLookup = {
    findByProductKey: () => ((lookups += 1), Promise.resolve(Some({ tenantId: OTHER_TENANT_ID, productId: PRODUCT, config: { owner: { productId: PRODUCT }, issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] } }))),
    isOriginAllowedByAnyProduct: () => Promise.resolve(false),
    // ADR-0116 §2: a group's widget names its group with `group-key`; the group has its own issuer and keys.
    findByGroupKey: (key: string) => ((groupLookups += 1), Promise.resolve(key === GROUP ? Some({ tenantId: OTHER_TENANT_ID, groupId: GROUP, config: groupConfig }) : None)),
    isOriginAllowedByAnyGroup: () => Promise.resolve(false),
  };
  const verifier: CustomerTokenVerifier = { verify: (_token, config) => (verified.push(config), Promise.resolve(Ok(claims))) };
  const resolveCalls: unknown[] = [];
  const resolve = { execute: (command: unknown) => (resolveCalls.push(command), Promise.resolve(outcome)) } as unknown as ResolveContact;
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
  const portals = { isToken: (token: string) => token.startsWith('portal.'), customerOf: vi.fn<PortalSessions['customerOf']>() };
  const guard = new ContactAuthGuard(lookup, verifier, resolve, portals);
  const failure = async (): Promise<unknown> => guard.canActivate(context).then(() => undefined, (error: unknown) => error);

  beforeEach(() => {
    request.headers = { 'product-key': PRODUCT, authorization: 'Bearer a.b.c' };
    delete request.tasukeContact;
    lines = [];
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => void lines.push(String(message)));
    outcome = Ok({ contactId: CONTACT, companyId: null, created: false });
    resolveCalls.length = 0;
    lookups = 0;
    groupLookups = 0;
    verified.length = 0;
    groupConfig = { owner: { groupId: GROUP }, issuer: 'https://auth.portal.example.com', jwksUri: 'https://auth.portal.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] };
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('leaves the CONTACT actor of the resolved contact on the request, in the tenant of its product (ADR-0030 §3)', async () => {
    expect(await guard.canActivate(context)).toBe(true);
    expect(request.tasukeContact).toEqual({ type: 'CONTACT', tenantId: OTHER_TENANT_ID, contactId: CONTACT, productId: PRODUCT, companyScope: false });
    expect(lookups).toBe(1);
  });

  it('resolves the contact as the system of that same tenant: the contact does not exist yet to be its own actor', async () => {
    await guard.canActivate(context);
    expect(resolveCalls).toMatchObject([{ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'contact-authentication' } }]);
  });

  it('asks the directory nothing for a request without credentials: it is refused before', async () => {
    request.headers = { 'product-key': PRODUCT };
    expect(await failure()).toBeInstanceOf(DomainProblemException);
    expect(lookups).toBe(0);
  });

  // A resolution that lost a race and kept losing is handed back (ADR-0032) as the conflict
  // it is, not as a bad credential (401) and not as a success with a half-resolved contact.
  it.each([
    ['a duplicate address that persisted', new ContactAlreadyExistsError('EMAIL')],
    ['a duplicate identity that persisted', new ContactAlreadyExistsError('IDENTITY')],
    ['a stale write that persisted', new ConcurrencyError('Contact', CONTACT)],
  ])('hands %s back as that domain error for the 409 problem, with no actor and no personal data in the log', async (_, error) => {
    outcome = Err(error);
    const thrown = await failure();
    expect(thrown).toBeInstanceOf(DomainProblemException);
    expect((thrown as DomainProblemException).domainError).toBe(error);
    expect((thrown as DomainProblemException).headers).toEqual({}); // a conflict is not a challenge: no WWW-Authenticate
    expect(request.tasukeContact).toBeUndefined();
    expect(lines.join('\n')).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_NAME}|${SECRET_USER}`));
  });

  it('answers the same generic 401 challenge as any bad credential for claims a contact cannot be made of', async () => {
    outcome = Err(new InvalidContactDataError('displayName'));
    const thrown = (await failure()) as DomainProblemException;
    expect(thrown.domainError).toBeInstanceOf(CustomerAuthenticationFailedError);
    expect(thrown.headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
    expect(request.tasukeContact).toBeUndefined();
  });

  // R4 (ADR-0044): on a browser request the CORS middleware has already read the product; the guard takes it from the request instead of reading it again.
  it('uses the product the CORS middleware read for this request, without reading it again', async () => {
    const counting = { ...lookup, findByProductKey: vi.fn((key: string) => lookup.findByProductKey(key)) };
    const once = new ContactAuthGuard(counting, verifier, resolve, portals);
    const product = await lookup.findByProductKey(PRODUCT);
    Object.assign(request, { tasukeCustomerProduct: { productKey: PRODUCT, product } });
    expect(await once.canActivate(context)).toBe(true);
    expect(counting.findByProductKey).not.toHaveBeenCalled();
    Object.assign(request, { tasukeCustomerProduct: { productKey: 'another-key', product } }); // read for another key: not this request's product
    expect(await once.canActivate(context)).toBe(true);
    expect(counting.findByProductKey).toHaveBeenCalledOnce();
    delete (request as Record<string, unknown>)['tasukeCustomerProduct'];
  });

  // ADR-0116 §2: the widget of a group sends `group-key` instead of `product-key`; the token is verified with the GROUP's keys and issuer only, the contact is
  // resolved by (groupId, sub), and the actor is scoped to the group (no product).
  describe('a customer of a product group (ADR-0116 §2)', () => {
    it('verifies the token with the group\'s identity and leaves a CONTACT actor of the group, without a product', async () => {
      request.headers = { 'group-key': GROUP, authorization: 'Bearer a.b.c' };
      expect(await guard.canActivate(context)).toBe(true);
      expect(request.tasukeContact).toEqual({ type: 'CONTACT', tenantId: OTHER_TENANT_ID, contactId: CONTACT, groupId: GROUP, companyScope: false });
      expect(verified).toEqual([groupConfig]);
      expect([lookups, groupLookups]).toEqual([0, 1]);
      expect(resolveCalls).toMatchObject([{ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID }, systemUser: { groupId: GROUP, externalUserId: SECRET_USER } }]);
      expect((resolveCalls[0] as { systemUser: object }).systemUser).not.toHaveProperty('productId');
    });

    it.each([
      ['both keys at once', { 'product-key': PRODUCT, 'group-key': GROUP, authorization: 'Bearer a.b.c' }],
      ['a group key that is not a key', { 'group-key': 'not a key!', authorization: 'Bearer a.b.c' }],
      ['a group the directory does not know', { 'group-key': '00000000-0000-7000-8000-0000000000ef', authorization: 'Bearer a.b.c' }],
    ])('answers the one generic 401 challenge for %s, with no actor', async (_, headers) => {
      request.headers = headers;
      const thrown = (await failure()) as DomainProblemException;
      expect(thrown.domainError).toBeInstanceOf(CustomerAuthenticationFailedError);
      expect(thrown.headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
      expect(request.tasukeContact).toBeUndefined();
      expect(verified).toEqual([]);
    });

    it('asks the directory nothing when both keys are sent', async () => {
      request.headers = { 'product-key': PRODUCT, 'group-key': GROUP, authorization: 'Bearer a.b.c' };
      await failure();
      expect([lookups, groupLookups]).toEqual([0, 0]);
    });

    it('answers the generic 401 for a group that never configured its customer identity', async () => {
      groupConfig = null;
      request.headers = { 'group-key': GROUP, authorization: 'Bearer a.b.c' };
      expect(((await failure()) as DomainProblemException).domainError).toBeInstanceOf(CustomerAuthenticationFailedError);
    });

    it('uses the group the CORS middleware read for this request, without reading it again', async () => {
      request.headers = { 'group-key': GROUP, authorization: 'Bearer a.b.c' };
      const group = await lookup.findByGroupKey(GROUP);
      groupLookups = 0;
      Object.assign(request, { tasukeCustomerGroup: { groupKey: GROUP, group } });
      expect(await guard.canActivate(context)).toBe(true);
      expect(groupLookups).toBe(0);
      delete (request as Record<string, unknown>)['tasukeCustomerGroup'];
    });
  });
  // ADR-0170 §10: the mark opens what the people of a company did, so it is worth the company that the product speaks of and no other.
  it.each([
    ['of the company of the contact', { companyId: COMPANY }, true],
    ['of no company', { companyId: null }, false],
    ['of a company its token names and nobody registered, whatever company the contact has', { companyId: COMPANY, claimedCompanyUnknown: true as const }, false],
  ])('gives the scope that the token asks for %s', async (_, resolved, companyScope) => {
    outcome = Ok({ contactId: CONTACT, created: false, ...resolved });
    const asking = new ContactAuthGuard(lookup, { verify: () => Promise.resolve(Ok({ ...claims, companyScope: true })) }, resolve, portals);
    expect(await asking.canActivate(context)).toBe(true);
    expect(request.tasukeContact).toMatchObject({ contactId: CONTACT, companyScope });
  });

  // ADR-0176 §5: the short token of the page of a portal opens the academy, and nothing else.
  describe('the token of a portal', () => {
    class Tickets {
      list = () => undefined;
    }
    @AllowsPortalSession()
    class Academy {
      read = () => undefined;
    }
    class Articles {
      @AllowsPortalSession()
      read(): void {}
      suggest(): void {}
    }
    const at = (controller: new () => object, handler: unknown) => ({ ...context, getClass: () => controller, getHandler: () => handler }) as unknown as ExecutionContext;
    const reads = (): readonly [ExecutionContext, ExecutionContext] => [at(Academy, () => undefined), at(Articles, Object.getOwnPropertyDescriptor(Articles.prototype, 'read')?.value)];
    const refusal = async (where: ExecutionContext) => guard.canActivate(where).then(() => undefined, (error: unknown) => error as DomainProblemException);
    beforeEach(() => {
      request.headers = { 'product-key': PRODUCT, authorization: 'Bearer portal.b.c' };
      portals.customerOf.mockReset().mockResolvedValue(Some({ contactId: CONTACT, companyScope: true }));
    });

    it('lets in who entered, for the academy of the product or of the group it was asked for', async () => {
      for (const where of reads()) expect(await guard.canActivate(where)).toBe(true);
      expect(request.tasukeContact).toEqual({ type: 'CONTACT', tenantId: OTHER_TENANT_ID, contactId: CONTACT, productId: PRODUCT, companyScope: true });
      expect(customerTokenDataOf(request)).toEqual({ fieldOptions: {}, context: {} });
      expect(portals.customerOf).toHaveBeenCalledWith('portal.b.c', { productId: PRODUCT });
      request.headers = { 'group-key': GROUP, authorization: 'Bearer portal.b.c' };
      expect(await guard.canActivate(reads()[0])).toBe(true);
      expect(request.tasukeContact).toEqual({ type: 'CONTACT', tenantId: OTHER_TENANT_ID, contactId: CONTACT, groupId: GROUP, companyScope: true });
      expect(portals.customerOf).toHaveBeenLastCalledWith('portal.b.c', { groupId: GROUP });
      expect([verified, resolveCalls]).toEqual([[], []]); // it is no token of the product
    });

    it('is refused anywhere else as any bad credential, without asking whose it is', async () => {
      for (const where of [at(Tickets, () => undefined), at(Articles, Object.getOwnPropertyDescriptor(Articles.prototype, 'suggest')?.value)]) {
        const thrown = await refusal(where);
        expect(thrown?.domainError).toBeInstanceOf(CustomerAuthenticationFailedError);
        expect(thrown?.headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
      }
      expect(portals.customerOf).not.toHaveBeenCalled();
      expect([request.tasukeContact, lines]).toEqual([undefined, Array(2).fill('contact_auth_failed reason=PORTAL_TOKEN_NOT_ALLOWED')]);
    });

    it('is refused once its session ended, also where the academy is', async () => {
      portals.customerOf.mockResolvedValue(None);
      expect((await refusal(reads()[0]))?.domainError).toBeInstanceOf(CustomerAuthenticationFailedError);
      expect([request.tasukeContact, lines]).toEqual([undefined, ['contact_auth_failed reason=PORTAL_SESSION_ENDED']]);
    });
  });

  // ADR-0118 §7, §8: the options and context a product signs into the token are data, never authorization (golden rule 9). The guard leaves them on a key of their
  // own: the actor, its scopes and the contact it resolves stay exactly what they are without them, and nothing of them reaches the contact.
  describe('the custom field data of the token (ADR-0118 §7, §8)', () => {
    const tokenData = { fieldOptions: { projectId: [{ value: 'prj_123', label: 'Obra Las Condes' }] }, context: { plan: 'enterprise', seats: 42 } };
    const withData = new ContactAuthGuard(lookup, { verify: () => Promise.resolve(Ok({ ...claims, companyScope: true, tokenData })) }, resolve, portals);
    const withoutData = new ContactAuthGuard(lookup, { verify: () => Promise.resolve(Ok({ ...claims, companyScope: true })) }, resolve, portals);
    const dataOf = (): unknown => (request as Record<string, unknown>)[CUSTOMER_TOKEN_DATA_KEY];
    afterEach(() => {
      delete (request as Record<string, unknown>)[CUSTOMER_TOKEN_DATA_KEY];
    });

    it('leaves the data on its own request key, never on the actor', async () => {
      outcome = Ok({ contactId: CONTACT, companyId: COMPANY, created: false });
      expect(await withData.canActivate(context)).toBe(true);
      expect(dataOf()).toEqual(tokenData);
      expect(customerTokenDataOf(request)).toEqual(tokenData);
      expect(CUSTOMER_TOKEN_DATA_KEY).not.toBe(CONTACT_ACTOR_KEY);
    });

    it('builds the same actor and resolves the same contact with or without the data', async () => {
      outcome = Ok({ contactId: CONTACT, companyId: COMPANY, created: false });
      await withoutData.canActivate(context);
      const [actorWithout, resolvedWithout] = [request.tasukeContact, resolveCalls.splice(0)];
      await withData.canActivate(context);
      expect(request.tasukeContact).toEqual(actorWithout);
      expect(request.tasukeContact).toEqual({ type: 'CONTACT', tenantId: OTHER_TENANT_ID, contactId: CONTACT, productId: PRODUCT, companyScope: true });
      expect(resolveCalls).toEqual(resolvedWithout);
      expect(JSON.stringify(resolveCalls)).not.toMatch(/prj_123|Obra Las Condes|enterprise|projectId|plan/);
    });

    it('leaves empty data for a token without the claims', async () => {
      await withoutData.canActivate(context);
      expect(dataOf()).toEqual({ fieldOptions: {}, context: {} });
    });

    it('carries the same flat data for the widget of a group (ADR-0116; no namespacing by product)', async () => {
      request.headers = { 'group-key': GROUP, authorization: 'Bearer a.b.c' };
      await withData.canActivate(context);
      expect(dataOf()).toEqual(tokenData);
      expect(request.tasukeContact).toEqual({ type: 'CONTACT', tenantId: OTHER_TENANT_ID, contactId: CONTACT, groupId: GROUP, companyScope: false });
    });

    it('leaves no data when the authentication fails', async () => {
      outcome = Err(new InvalidContactDataError('displayName'));
      await withData.canActivate(context).catch(() => undefined);
      expect(dataOf()).toBeUndefined();
    });

    it('never logs the data', async () => {
      await withData.canActivate(context);
      expect(lines.join('\n')).not.toMatch(/prj_123|Obra Las Condes|enterprise/);
    });
  });
});
