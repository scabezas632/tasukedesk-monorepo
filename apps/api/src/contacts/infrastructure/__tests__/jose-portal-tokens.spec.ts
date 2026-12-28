import { generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AuthenticationFailedError } from '../../../identity/domain/identity.errors.js';
import { JoseAgentTokens } from '../../../identity/infrastructure/jose-agent-tokens.js';
import { RESERVED_CUSTOMER_ISSUERS } from '../../../products/domain/customer-identity.js';
import { JosePortalTokens, NoPortalTokens, PORTAL_TOKEN_AUDIENCE, PORTAL_TOKEN_ISSUER } from '../jose-portal-tokens.js';

const SESSION = '00000000-0000-7000-8000-0000000000f1';
const START = new Date('2026-12-28T12:00:00.000Z');
const pemOf = () => generateKeyPairSync('ed25519').privateKey;
const [key, other] = [pemOf(), pemOf()];
const pem = (value: typeof key): string => value.export({ type: 'pkcs8', format: 'pem' }).toString();

/** ADR-0176 §5: the short token that the page of a portal gives the academy. */
describe('the short token of a portal', () => {
  const clock = new FakeClock(START);
  const tokens = new JosePortalTokens(pem(key), 'k1', clock);
  const inFiveMinutes = new Date(START.getTime() + 300_000);
  const signed = (claims: Record<string, unknown>, header: Record<string, unknown> = {}, by = key) =>
    new SignJWT({ iss: PORTAL_TOKEN_ISSUER, aud: PORTAL_TOKEN_AUDIENCE, sid: SESSION, exp: START.getTime() / 1000 + 60, ...claims }).setProtectedHeader({ alg: 'EdDSA', kid: 'k1', ...header }).sign(by);

  it('names its session and nothing else', async () => {
    const token = await tokens.issue(SESSION, inFiveMinutes);
    expect(JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString())).toEqual({ iss: PORTAL_TOKEN_ISSUER, aud: PORTAL_TOKEN_AUDIENCE, sid: SESSION, iat: START.getTime() / 1000, exp: START.getTime() / 1000 + 300 });
    expect((await tokens.sessionOf(token)).unwrap()).toBe(SESSION);
    expect(tokens.isOne(token)).toBe(true);
  });

  it('is no longer good once it expires', async () => {
    const later = new FakeClock(new Date(inFiveMinutes.getTime() + 6_000));
    expect((await new JosePortalTokens(pem(key), 'k1', later).sessionOf(await tokens.issue(SESSION, inFiveMinutes))).isNone()).toBe(true);
  });

  it.each([
    ['another audience', { aud: 'tasuke-api' }, {}],
    ['the audience of the widget', { aud: 'tasuke-contact' }, {}],
    ['another issuer', { iss: 'tasuke' }, {}],
    ['no session', { sid: undefined }, {}],
    ['a session that is no id', { sid: 'nada' }, {}],
    ['no expiry', { exp: undefined }, {}],
    ['another key id', {}, { kid: 'k2' }],
  ])('is refused with %s', async (_, claims, header) => {
    expect((await tokens.sessionOf(await signed(claims, header))).isNone()).toBe(true);
  });

  it('is refused when somebody else signed it, and when it is no token', async () => {
    expect((await tokens.sessionOf(await signed({}, {}, other))).isNone()).toBe(true);
    expect([(await tokens.sessionOf('a.b.c')).isNone(), tokens.isOne('a.b.c'), tokens.isOne('')]).toEqual([true, false, false]);
  });

  it('is never taken for the token of an agent, nor one of an agent for it (golden rule 10)', async () => {
    const agents = new JoseAgentTokens(pem(key), 'k1', clock, new FakeIdGenerator()); // the same key signs both
    expectErr(await agents.verify(await tokens.issue(SESSION, inFiveMinutes)), AuthenticationFailedError);
    const { accessToken } = await agents.issue(SESSION, TEST_TENANT_ID, SESSION);
    expect([(await tokens.sessionOf(accessToken)).isNone(), tokens.isOne(accessToken)]).toEqual([true, false]);
  });

  it('has an issuer that no product may configure', () => {
    expect(RESERVED_CUSTOMER_ISSUERS).toContain(PORTAL_TOKEN_ISSUER);
  });

  it('does not exist in an installation without a key to sign it', async () => {
    const none = new NoPortalTokens();
    await expect(none.issue()).rejects.toThrow();
    expect([(await none.sessionOf()).isNone(), none.isOne(await tokens.issue(SESSION, inFiveMinutes))]).toEqual([true, true]);
  });
});
