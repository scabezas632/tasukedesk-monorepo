import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryPortalSessionStore } from '../../../../test/fakes/in-memory-portal-session.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { Contact } from '../../domain/contact.js';
import { InvalidContactDataError } from '../../domain/contact.errors.js';
import { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../domain/customer-authentication.errors.js';
import { PortalSignInFailedError } from '../../domain/portal-session.errors.js';
import { PORTAL_SESSION_SECONDS, PortalSessions } from '../portal-sessions.js';
import { BeginPortalVisit, FinishPortalVisit, PORTAL_RETURN_SECONDS, PORTAL_VISIT_SECONDS, ReturnToPortal } from '../portal-sign-in.js';
import type { CustomerPortal } from '../ports/customer-portals.js';
import type { CustomerIdentityConfig, CustomerIdentityOwner } from '../ports/customer-token.verifier.js';
import type { PortalSignInClaims } from '../ports/portal-tokens.js';
import type { ResolveContactCommand, ResolveContactError, ResolvedContact } from '../resolve-contact.js';

const [PRODUCT, GROUP, CONTACT, COMPANY, ARTICLE] = ['aa', 'ba', 'c1', 'd1', 'f1'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string];
const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000d2';
const [DOMAIN, OTHER_DOMAIN] = ['academia.example.com', 'academy.example.org'];
const START = new Date('2026-12-28T12:00:00.000Z');
const customer = { externalUserId: 'user-1', email: 'ana@example.test', displayName: 'Ana Pérez', companyName: 'Constructora Norte', companyScope: true };

/** ADR-0176 §4, §5: entering a portal with the account of the product, and staying in it. */
describe('entering a portal', () => {
  let clock: FakeClock;
  let store: InMemoryPortalSessionStore;
  let portals: Map<string, CustomerPortal>;
  let config: CustomerIdentityConfig | null;
  /** What the token of the product says; by default, for the visit in course. */
  let signed: Result<Omit<PortalSignInClaims, 'nonce'> & { readonly nonce?: string }, CustomerAuthenticationFailedError | CustomerIdentityUnavailableError>;
  let resolved: Result<ResolvedContact, ResolveContactError>;
  let asked: ResolveContactCommand[];
  /** The company of the contact now. */
  let company: string | null;
  let nonce: string;
  let deps: ConstructorParameters<typeof BeginPortalVisit>[0] & ConstructorParameters<typeof ReturnToPortal>[0] & ConstructorParameters<typeof FinishPortalVisit>[0] & Omit<ConstructorParameters<typeof PortalSessions>[0], 'tokens' | 'contacts'>;
  let sessions: PortalSessions;

  const identity = (owner: CustomerIdentityOwner, issuer = 'https://auth.example.test'): CustomerIdentityConfig => ({ owner, issuer, jwksUri: 'https://auth.example.test/jwks', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] });

  beforeEach(() => {
    clock = new FakeClock(START);
    store = new InMemoryPortalSessionStore();
    portals = new Map([[DOMAIN, { owner: { productId: PRODUCT }, signInUrl: 'https://app.example.com/entrar?desde=academia', onSince: START }]]);
    config = identity({ productId: PRODUCT });
    signed = Ok({ customer, jti: 'token-1', uselessFrom: new Date(START.getTime() + 330_000) });
    resolved = Ok({ contactId: CONTACT, companyId: COMPANY, created: false });
    asked = [];
    company = COMPANY;
    let secret = 0;
    const resolver = { execute: (command: ResolveContactCommand) => (asked.push(command), Promise.resolve(resolved)) };
    const secrets = { next: () => `secret-${(secret += 1)}`, digest: (value: string) => `digest(${value})` };
    const identities = {
      findByProductKey: (id: string) => Promise.resolve(id === PRODUCT ? Some({ tenantId: TEST_TENANT_ID, productId: id, config }) : None),
      findByGroupKey: (id: string) => Promise.resolve(id === GROUP ? Some({ tenantId: TEST_TENANT_ID, groupId: id, config }) : None),
    };
    const verifier = { verifyForPortal: () => Promise.resolve(signed.map((claims) => ({ nonce, ...claims }))) };
    const tokens = {
      issue: (sessionId: string, expiresAt: Date) => Promise.resolve(`${sessionId} until ${expiresAt.toISOString()}`),
      isOne: () => true,
      sessionOf: (token: string) => Promise.resolve(token.includes(' until ') ? Some(token.slice(0, token.indexOf(' '))) : None),
    };
    const onAt = (domain: string) => Promise.resolve(portals.has(domain) ? Some(portals.get(domain) as CustomerPortal) : None);
    deps = { portals: { onAt }, identities, secrets, store, verifier, resolver, clock, ids: new FakeIdGenerator() };
    const contacts = { findById: (id: string) => Promise.resolve(id === CONTACT ? Some({ companyId: company } as Contact) : None) };
    sessions = new PortalSessions({ ...deps, tokens, contacts });
  });

  const at = (instant: Date) => {
    clock.advance({ milliseconds: instant.getTime() - clock.now().getTime() });
  };
  const begin = async (place?: string, domain = DOMAIN) => {
    const begun = expectOk(await new BeginPortalVisit(deps).execute({ domain, place }));
    nonce = new URL(begun.location).searchParams.get('nonce') ?? '';
    return begun;
  };
  const comeBack = (domain = DOMAIN) => new ReturnToPortal(deps).execute({ domain, token: 'signed-by-the-product' });
  const finish = (code: string, visit: string | undefined, domain = DOMAIN) => new FinishPortalVisit(deps).execute({ domain, code, visit });
  const failure = async (outcome: Promise<Result<unknown, PortalSignInFailedError>>) => expectErr(await outcome, PortalSignInFailedError).reason;
  const enter = async () => {
    const { visit } = await begin();
    return expectOk(await finish(expectOk(await comeBack()).code, visit));
  };
  const customerNow = async (secret: string) => {
    const token = await sessions.tokenFor(DOMAIN, secret);
    if (token.isNone()) return 'ended';
    const found = await sessions.customerOf(token.unwrap().accessToken, { productId: PRODUCT });
    return found.isSome() ? found.unwrap() : 'nobody';
  };

  it('goes to the page of the product with the number of the visit, and never says where to come back', async () => {
    const { location, visit, expiresAt } = await begin();
    const url = new URL(location);
    expect([url.origin + url.pathname, [...url.searchParams.keys()]]).toEqual(['https://app.example.com/entrar', ['desde', 'nonce']]);
    expect(expiresAt).toEqual(new Date(START.getTime() + PORTAL_VISIT_SECONDS * 1000));
    expect(PORTAL_VISIT_SECONDS).toBe(15 * 60);
    expect(nonce).toMatch(/^digest\(/); // what the browser keeps is not what the product is told
    expect(location).not.toContain(visit);
  });

  it('opens a session of 8 hours for the contact of the widget, and the page that was asked for', async () => {
    const asks = `tasuke-course=${GROUP}&tasuke-article=${ARTICLE}`;
    const { visit } = await begin(asks);
    expect(visit).toMatch(/^[\w.=&-]+$/); // it goes whole in a cookie
    const { code } = expectOk(await comeBack());
    const { secret, expiresAt, place } = expectOk(await finish(code, visit));
    expect([expiresAt, place, PORTAL_SESSION_SECONDS]).toEqual([new Date(START.getTime() + 8 * 3_600_000), asks, 8 * 3600]);
    expect(asked).toEqual([
      { actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'contact-authentication' }, systemUser: { productId: PRODUCT, externalUserId: 'user-1', email: 'ana@example.test', displayName: 'Ana Pérez', companyName: 'Constructora Norte' } },
    ]);
    expect(await customerNow(secret)).toEqual({ contactId: CONTACT, companyScope: true });
    expect(JSON.stringify(store.sessions.values())).not.toMatch(/Ana|ana@|user-1|"secret-/); // neither who they are nor what the cookie holds
  });

  it.each(['a; Domain=example.com', 'a\r\nSet-Cookie: b=c', 'x'.repeat(401), ''])('begins without a page that a cookie cannot keep: %j', async (place) => {
    const { visit } = await begin(place);
    expect(visit.split('.')).toHaveLength(2);
    const { code } = expectOk(await comeBack());
    expect(expectOk(await finish(code, visit)).place).toBeNull();
  });

  it('is the same with a group, whose customers are its own', async () => {
    portals.set(DOMAIN, { owner: { groupId: GROUP }, signInUrl: 'https://app.example.com/entrar', onSince: START });
    config = identity({ groupId: GROUP });
    await enter();
    expect(asked[0]?.systemUser).toMatchObject({ groupId: GROUP, externalUserId: 'user-1' });
    expect(asked[0]?.systemUser).not.toHaveProperty('productId');
  });

  it.each([
    ['says nothing of it', { ...customer, companyScope: false }, { companyId: COMPANY }],
    ['belongs to none', customer, { companyId: null }],
    ['comes from one that nobody registered', customer, { companyId: COMPANY, claimedCompanyUnknown: true as const }],
  ])('does not follow a company when the customer %s', async (_, person, contact) => {
    signed = Ok({ customer: person, jti: 'token-1', uselessFrom: new Date(START.getTime() + 330_000) });
    resolved = Ok({ contactId: CONTACT, created: false, ...contact });
    expect(await customerNow((await enter()).secret)).toEqual({ contactId: CONTACT, companyScope: false });
  });

  describe('does not let in', () => {
    it('another browser that brings the code: not one without a visit, nor with a visit of its own', async () => {
      const mine = await begin();
      const minesNonce = nonce;
      const theirs = await begin();
      nonce = minesNonce;
      for (const [jti, visit] of [['1', undefined], ['2', theirs.visit], ['3', 'anything'], ['4', `${mine.visit}0`]] as const) {
        signed = Ok({ customer, jti, uselessFrom: new Date(START.getTime() + 330_000) });
        const { code } = expectOk(await comeBack());
        expect(await failure(finish(code, visit))).toBe('ANOTHER_VISIT');
        expect(await failure(finish(code, mine.visit))).toBe('UNKNOWN_CODE'); // whoever brings it first burns it
      }
      expect([asked, store.sessions.values()]).toEqual([[], []]);
    });

    it('a code twice, late or made up', async () => {
      const { visit } = await begin();
      const { code } = expectOk(await comeBack());
      expectOk(await finish(code, visit));
      expect([await failure(finish(code, visit)), await failure(finish('made-up', visit))]).toEqual(['UNKNOWN_CODE', 'UNKNOWN_CODE']);
      signed = Ok({ customer, jti: 'token-2', uselessFrom: new Date(START.getTime() + 330_000) });
      const late = expectOk(await comeBack());
      clock.advance({ seconds: PORTAL_RETURN_SECONDS });
      expect(await failure(finish(late.code, visit))).toBe('UNKNOWN_CODE');
    });

    it('a token twice', async () => {
      await begin();
      expectOk(await comeBack());
      expect(await failure(comeBack())).toBe('TOKEN_REPLAYED');
    });

    it('a visit that lasted more than 15 minutes, whatever its browser says', async () => {
      const { visit } = await begin();
      clock.advance({ seconds: PORTAL_VISIT_SECONDS });
      const { code } = expectOk(await comeBack());
      expect(await failure(finish(code, visit))).toBe('VISIT_EXPIRED');
      signed = Ok({ customer, jti: 'token-2', uselessFrom: new Date(START.getTime() + 2_000_000) });
      const stretched = visit.replace(/\d{10}/, String(START.getTime() / 1000 + 99_999));
      expect(stretched).not.toBe(visit);
      expect(await failure(finish(expectOk(await comeBack()).code, stretched))).toBe('ANOTHER_VISIT');
    });

    it('a return to the domain of another portal', async () => {
      portals.set(OTHER_DOMAIN, { owner: { productId: PRODUCT }, signInUrl: 'https://app.example.com/otra', onSince: START });
      const { visit } = await begin();
      const { code } = expectOk(await comeBack(OTHER_DOMAIN));
      expect(await failure(finish(code, visit, DOMAIN))).toBe('ANOTHER_VISIT');
      signed = Ok({ customer, jti: 'token-2', uselessFrom: new Date(START.getTime() + 330_000) });
      expect(await failure(finish(expectOk(await comeBack(OTHER_DOMAIN)).code, visit, OTHER_DOMAIN))).toBe('ANOTHER_VISIT');
    });

    it('anybody where no portal is on, or whose owner does not say how it signs its customers', async () => {
      const { visit } = await begin();
      config = null;
      expect(await failure(comeBack())).toBe('IDENTITY_NOT_CONFIGURED');
      portals.clear();
      expect([await failure(new BeginPortalVisit(deps).execute({ domain: DOMAIN })), await failure(comeBack()), await failure(finish('x', visit))]).toEqual(['NO_PORTAL', 'NO_PORTAL', 'NO_PORTAL']);
    });

    it.each([
      ['its token does not hold', new CustomerAuthenticationFailedError('BAD_SIGNATURE'), 'BAD_SIGNATURE'],
      ['its keys cannot be read', new CustomerIdentityUnavailableError(PRODUCT, 'JWKS_TIMEOUT'), 'JWKS_TIMEOUT'],
    ])('a customer when %s, and the log knows why', async (_, error, reason) => {
      await begin();
      signed = Err(error);
      expect(await failure(comeBack())).toBe(reason);
      expect(store.returns.values()).toEqual([]);
    });

    it.each([
      ['no contact can be made of', new InvalidContactDataError('email'), 'INVALID_CLAIMS'],
      ['somebody else is changing', new ConcurrencyError('Contact', CONTACT), 'CONTACT_BUSY'],
    ])('a customer that %s', async (_, error, reason) => {
      const { visit } = await begin();
      const { code } = expectOk(await comeBack());
      resolved = Err(error);
      expect(await failure(finish(code, visit))).toBe(reason);
      expect(store.sessions.values()).toEqual([]);
    });

    it('who came back before the keys changed, or before the portal was turned off and on', async () => {
      const { visit } = await begin();
      const first = expectOk(await comeBack());
      config = identity({ productId: PRODUCT }, 'https://new.example.test');
      expect(await failure(finish(first.code, visit))).toBe('PORTAL_CHANGED');
      signed = Ok({ customer, jti: 'token-2', uselessFrom: new Date(START.getTime() + 330_000) });
      const second = expectOk(await comeBack());
      clock.advance({ seconds: 1 });
      portals.set(DOMAIN, { ...(portals.get(DOMAIN) as CustomerPortal), onSince: clock.now() });
      expect(await failure(finish(second.code, visit))).toBe('PORTAL_CHANGED');
    });
  });

  describe('a session', () => {
    it('gives the academy tokens of 5 minutes, never longer than itself', async () => {
      const { secret, expiresAt } = await enter();
      expect((await sessions.tokenFor(DOMAIN, secret)).unwrap()).toMatchObject({ expiresIn: 300 });
      at(new Date(expiresAt.getTime() - 60_000));
      expect((await sessions.tokenFor(DOMAIN, secret)).unwrap()).toMatchObject({ expiresIn: 60 });
    });

    it('ends after 8 hours, and is not renewed by using it', async () => {
      const { secret, expiresAt } = await enter();
      const { accessToken } = (await sessions.tokenFor(DOMAIN, secret)).unwrap();
      at(new Date(expiresAt.getTime() - 1));
      expect(await sessions.isOpen(DOMAIN, secret)).toBe(true);
      at(expiresAt);
      expect([await sessions.isOpen(DOMAIN, secret), await customerNow(secret), (await sessions.customerOf(accessToken, { productId: PRODUCT })).isNone()]).toEqual([false, 'ended', true]);
    });

    it('ends with «Salir», and its tokens with it', async () => {
      const { secret } = await enter();
      const { accessToken } = (await sessions.tokenFor(DOMAIN, secret)).unwrap();
      await sessions.end(secret);
      await sessions.end(secret);
      expect([await customerNow(secret), (await sessions.customerOf(accessToken, { productId: PRODUCT })).isNone()]).toEqual(['ended', true]);
    });

    it('ends at once when the portal is turned off, and does not come back with it', async () => {
      const { secret } = await enter();
      const { accessToken } = (await sessions.tokenFor(DOMAIN, secret)).unwrap();
      const on = portals.get(DOMAIN) as CustomerPortal;
      portals.clear();
      expect(await customerNow(secret)).toBe('ended');
      clock.advance({ seconds: 1 });
      portals.set(DOMAIN, { ...on, onSince: clock.now() });
      expect([await customerNow(secret), (await sessions.customerOf(accessToken, { productId: PRODUCT })).isNone()]).toEqual(['ended', true]);
    });

    it('ends at once when the keys of the customers change, and not when only the sites of the widget do', async () => {
      const { secret } = await enter();
      config = { ...identity({ productId: PRODUCT }), allowedOrigins: ['https://app.example.com'] };
      expect(await customerNow(secret)).toMatchObject({ contactId: CONTACT });
      config = identity({ productId: PRODUCT }, 'https://new.example.test');
      expect(await customerNow(secret)).toBe('ended');
      config = null;
      expect(await customerNow(secret)).toBe('ended');
    });

    it('follows the company that the product said, and no other that the person moves to', async () => {
      const { secret } = await enter();
      company = OTHER_COMPANY;
      expect(await customerNow(secret)).toEqual({ contactId: CONTACT, companyScope: false });
      company = null;
      expect(await customerNow(secret)).toEqual({ contactId: CONTACT, companyScope: false });
      company = COMPANY;
      expect(await customerNow(secret)).toEqual({ contactId: CONTACT, companyScope: true });
    });

    it('ended by other keys, does not come back with the old ones', async () => {
      const [{ secret }, owner] = [await enter(), { productId: PRODUCT }];
      config = { ...identity(owner), allowedOrigins: ['https://app.example.com'] };
      await sessions.endOutdated(owner);
      expect(await customerNow(secret)).toMatchObject({ contactId: CONTACT }); // only the sites of the widget changed
      config = identity(owner, 'https://new.example.test');
      await sessions.endOutdated({ groupId: GROUP });
      expect(store.sessions.values()).toHaveLength(1); // that was of another
      await sessions.endOutdated(owner);
      config = identity(owner);
      expect(await customerNow(secret)).toBe('ended');

      signed = Ok({ customer, jti: 'token-2', uselessFrom: new Date(START.getTime() + 330_000) });
      const again = await enter();
      config = null; // it says no longer how it signs them, or it was turned off
      await sessions.endOutdated(owner);
      config = identity(owner);
      expect(await customerNow(again.secret)).toBe('ended');
    });

    it('is of its domain and of the academy of its portal, and of no other', async () => {
      const { secret } = await enter();
      portals.set(OTHER_DOMAIN, { owner: { groupId: GROUP }, signInUrl: 'https://app.example.com/otra', onSince: START });
      expect([(await sessions.tokenFor(OTHER_DOMAIN, secret)).isNone(), (await sessions.tokenFor(DOMAIN, 'made-up')).isNone()]).toEqual([true, true]);
      const { accessToken } = (await sessions.tokenFor(DOMAIN, secret)).unwrap();
      expect((await sessions.customerOf(accessToken, { groupId: GROUP })).isNone()).toBe(true);
      expect((await sessions.customerOf('not one', { productId: PRODUCT })).isNone()).toBe(true);
    });
  });
});
