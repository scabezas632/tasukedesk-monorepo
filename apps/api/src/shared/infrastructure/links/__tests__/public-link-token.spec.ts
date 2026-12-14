import { randomBytes } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { createPublicLinkTokens } from '../public-link-token.js';

const SUBJECT = '00000000-0000-7000-8000-0000000000f1';
const KEY = randomBytes(32);
const NEXT_KEY = randomBytes(32);
const SCOPE = { audience: 'tasuke-test', purpose: 'tasuke-test-token-v1' };
const expiresAt = new Date('2099-01-01T00:00:00.000Z');
const tokens = (scope = SCOPE) => createPublicLinkTokens({ keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: KEY }] } }, scope);
const claims = { subject: SUBJECT, tenantId: TEST_TENANT_ID, expiresAt };

describe('the token of a public link (ADR-0086 §3, ADR-0145 §9)', () => {
  it('says one subject of one organization until it expires, and nothing else', async () => {
    const token = await tokens().issue(claims);
    expect(await tokens().verify(token)).toEqual({ status: 'active', claims });
    expect(Object.keys(decodeJwt(token)).sort()).toEqual(['aud', 'exp', 'sub', 'tid']);
  });

  it('tells an expired token from one that was never valid', async () => {
    const past = new Date('2020-01-01T00:00:00.000Z');
    expect(await tokens().verify(await tokens().issue({ ...claims, expiresAt: past }))).toEqual({ status: 'expired', claims: { ...claims, expiresAt: past } });
    expect(await tokens().verify(`${await tokens().issue(claims)}x`)).toBeUndefined();
    expect(await tokens().verify('not-a-token')).toBeUndefined();
  });

  it.each([
    ['another audience', { ...SCOPE, audience: 'tasuke-other' }],
    ['a key of another purpose', { ...SCOPE, purpose: 'tasuke-other-token-v1' }],
  ])('refuses the token of another kind of link: %s', async (_, other) => {
    expect(await tokens().verify(await tokens(other).issue(claims))).toBeUndefined();
  });

  it('keeps the links already sent working after the sealing key rotates, while the keyring holds their key', async () => {
    const token = await tokens().issue(claims);
    const rotated = createPublicLinkTokens({ keyring: { activeKeyId: 'k2', keys: [{ id: 'k1', key: KEY }, { id: 'k2', key: NEXT_KEY }] } }, SCOPE);
    expect((await rotated.verify(token))?.status).toBe('active');
    expect(decodeProtectedHeader(await rotated.issue(claims)).kid).toBe('k2');
    const dropped = createPublicLinkTokens({ keyring: { activeKeyId: 'k2', keys: [{ id: 'k2', key: NEXT_KEY }] } }, SCOPE);
    expect(await dropped.verify(token)).toBeUndefined();
  });

  it('is unavailable without a sealing key: it issues nothing and no token is valid', async () => {
    const off = createPublicLinkTokens({ keyring: undefined }, SCOPE);
    expect(off.available).toBe(false);
    await expect(off.issue(claims)).rejects.toThrow();
    expect(await off.verify(await tokens().issue(claims))).toBeUndefined();
  });
});
