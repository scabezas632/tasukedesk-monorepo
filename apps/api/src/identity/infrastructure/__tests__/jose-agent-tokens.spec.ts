import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, generateKeyPair, SignJWT } from 'jose';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { AuthenticationFailedError } from '../../domain/identity.errors.js';
import { JoseAgentTokens } from '../jose-agent-tokens.js';
import { OTHER_TENANT_ID } from '../../../../test/support/tenant.js';

const pemOf = (type: 'ed25519' | 'rsa' = 'ed25519'): string => {
  const { privateKey } = type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ed25519');
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
};
const AGENT_ID = '00000000-0000-7000-8000-0000000000a1';
const KEY_ID = 'tasuke-agent-2026-01';

describe('JoseAgentTokens (Tasuke agent access tokens, EdDSA)', () => {
  let clock: FakeClock;
  let pem: string;
  let tokens: JoseAgentTokens;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    pem = pemOf();
    tokens = new JoseAgentTokens(pem, KEY_ID, clock, new FakeIdGenerator());
  });

  /** Same key, arbitrary claims/header: what a mistake or an attacker with another token type would present. */
  const forged = async (claims: Record<string, unknown>, alg = 'EdDSA', kid = KEY_ID): Promise<string> => {
    return new SignJWT(claims).setProtectedHeader({ alg, kid }).sign(createPrivateKey(pem));
  };
  const now = (): number => Math.floor(clock.now().getTime() / 1000);
  const good = (): Record<string, unknown> => ({ iss: 'tasuke', aud: 'tasuke-api', sub: AGENT_ID, tid: OTHER_TENANT_ID, iat: now(), exp: now() + 900, jti: 'j' });
  const reasonOf = async (jwt: string): Promise<string> => expectErr(await tokens.verify(jwt), AuthenticationFailedError).reason;

  it('issues a 15 minute token with iss, aud, sub, the tenant (tid), iat, exp and jti, and nothing about roles or people', async () => {
    const issued = await tokens.issue(AGENT_ID, OTHER_TENANT_ID);
    expect(issued.expiresIn).toBe(900);
    expect(decodeProtectedHeader(issued.accessToken)).toEqual({ alg: 'EdDSA', kid: KEY_ID, typ: 'JWT' });
    const claims = decodeJwt(issued.accessToken);
    // Q5 (ADR-0030): `tid` names the tenant the agent was let in; it is no role (golden rule 9): the guard checks it against the agent it loads.
    expect(claims).toEqual({ iss: 'tasuke', aud: 'tasuke-api', sub: AGENT_ID, tid: OTHER_TENANT_ID, iat: now(), exp: now() + 900, jti: expect.any(String) });
    expect(Object.keys(claims).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'jti', 'sub', 'tid']);
  });

  it('gives every token its own jti', async () => {
    const [a, b] = [decodeJwt((await tokens.issue(AGENT_ID, OTHER_TENANT_ID)).accessToken), decodeJwt((await tokens.issue(AGENT_ID, OTHER_TENANT_ID)).accessToken)];
    expect(a.jti).not.toBe(b.jti);
  });

  it('verifies its own token and answers the agent id and the tenant it names', async () => {
    expect(expectOk(await tokens.verify((await tokens.issue(AGENT_ID, OTHER_TENANT_ID)).accessToken))).toEqual({ agentId: AGENT_ID, tenantId: OTHER_TENANT_ID });
  });

  describe('the panel session it was issued for (`sid`, ADR-0102 §4: which identity signed this request in)', () => {
    const SESSION_ID = '00000000-0000-7000-8000-00000000c001';

    it('names the session of a panel token, and answers it on verification', async () => {
      const { accessToken } = await tokens.issue(AGENT_ID, OTHER_TENANT_ID, SESSION_ID);
      expect(decodeJwt(accessToken).sid).toBe(SESSION_ID);
      expect(expectOk(await tokens.verify(accessToken))).toEqual({ agentId: AGENT_ID, tenantId: OTHER_TENANT_ID, sessionId: SESSION_ID });
    });

    it('takes a token without a session (the exchange, or one issued before sessions were named)', async () => {
      expect(expectOk(await tokens.verify(await forged(good())))).toEqual({ agentId: AGENT_ID, tenantId: OTHER_TENANT_ID });
    });

    it.each([['not an id', 'session-1'], ['not text', 42]])('rejects a session that is %s', async (_, sid) => {
      expect(await reasonOf(await forged({ ...good(), sid }))).toBe('INVALID_CLAIMS');
    });
  });

  it('rejects an expired token, with a few seconds of tolerance', async () => {
    const { accessToken } = await tokens.issue(AGENT_ID, OTHER_TENANT_ID);
    clock.advance({ seconds: 900 + 3 });
    expectOk(await tokens.verify(accessToken));
    clock.advance({ seconds: 10 });
    expect(await reasonOf(accessToken)).toBe('TOKEN_EXPIRED');
  });

  it.each([
    ['a customer token (audience tasuke-contact)', { aud: 'tasuke-contact' }],
    ['an external agent token (audience tasuke-agent)', { aud: 'tasuke-agent' }],
    ['another issuer', { iss: 'https://accounts.example.test' }],
    ['no subject', { sub: undefined }],
    ['no expiry', { exp: undefined }],
    ['no tenant (a token issued before ADR-0030 named one)', { tid: undefined }],
    ['a tenant that is not an id', { tid: 'default' }],
    ['a tenant that is not text', { tid: 42 }],
  ])('rejects %s even when signed with the Tasuke key', async (_, overrides) => {
    expect(await reasonOf(await forged({ ...good(), ...overrides }))).toBe('INVALID_CLAIMS');
  });

  it('rejects tokens signed by another key, a different kid, other algorithms and none', async () => {
    const other = new JoseAgentTokens(pemOf(), KEY_ID, clock, new FakeIdGenerator());
    expect(await reasonOf((await other.issue(AGENT_ID, OTHER_TENANT_ID)).accessToken)).toBe('BAD_SIGNATURE');
    expect(await reasonOf(await forged(good(), 'EdDSA', 'rotated-away'))).toBe('UNKNOWN_KEY');
    const es256 = await new SignJWT(good()).setProtectedHeader({ alg: 'ES256', kid: KEY_ID }).sign((await generateKeyPair('ES256')).privateKey);
    expect(await reasonOf(es256)).toBe('ALGORITHM_NOT_ALLOWED');
    const hmac = await new SignJWT(good()).setProtectedHeader({ alg: 'HS256', kid: KEY_ID }).sign(new TextEncoder().encode('0123456789abcdef0123456789abcdef'));
    expect(await reasonOf(hmac)).toBe('ALGORITHM_NOT_ALLOWED');
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(good())).toString('base64url')}.`;
    expect(await reasonOf(none)).toBe('ALGORITHM_NOT_ALLOWED');
  });

  it.each(['', 'garbage', 'a.b.c'])('rejects the malformed token %j', async (jwt) => {
    expect(await reasonOf(jwt)).toBe('MALFORMED_TOKEN');
  });

  it('refuses to start with a key that is not an Ed25519 PKCS8 PEM, naming the variable only', () => {
    for (const bad of ['not a key', pemOf('rsa')]) {
      const error = (() => {
        try {
          return new JoseAgentTokens(bad, KEY_ID, clock, new FakeIdGenerator());
        } catch (e) {
          return e;
        }
      })();
      expect(error).toBeInstanceOf(InvalidEnvironmentError);
      expect((error as InvalidEnvironmentError).variables).toEqual(['AGENT_TOKEN_SIGNING_KEY']);
      expect((error as InvalidEnvironmentError).message).not.toContain('not a key');
    }
  });
});
