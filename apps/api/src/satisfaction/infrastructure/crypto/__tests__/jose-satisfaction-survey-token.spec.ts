import { createSecretKey, hkdfSync, randomBytes } from 'node:crypto';
import { decodeProtectedHeader, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { createSatisfactionSurveyTokenIssuer, SATISFACTION_SURVEY_TOKEN_AUDIENCE } from '../jose-satisfaction-survey-token.js';

const SURVEY = '00000000-0000-7000-8000-0000000000f1';
const KEY = randomBytes(32);
const NEXT_KEY = randomBytes(32);
// Whole seconds, because a JWT expiry has no milliseconds; always in the future, so the spec never expires.
const FUTURE = new Date(Math.ceil(Date.now() / 1000 + 30 * 24 * 60 * 60) * 1000);

describe('JoseSatisfactionSurveyTokenIssuer (ADR-0086 §3)', () => {
  const issuer = () =>
    createSatisfactionSurveyTokenIssuer({ keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: KEY }] } });

  it('issues and verifies a token for one survey until expiry', async () => {
    const expiresAt = FUTURE;
    const tokens = issuer();
    const token = await tokens.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt });
    const verified = await tokens.verify(token);
    expect(verified).toEqual({ status: 'active', claims: { surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt } });
  });

  it('returns expired status when the JWT is past exp but the signature is valid', async () => {
    const tokens = issuer();
    const expiresAt = new Date('2020-01-01T00:00:00.000Z');
    const token = await tokens.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt });
    const verified = await tokens.verify(token);
    expect(verified?.status).toBe('expired');
    expect(verified?.claims.surveyId).toBe(SURVEY);
  });

  it('refuses a tampered token', async () => {
    const tokens = issuer();
    const token = await tokens.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt: FUTURE });
    const claims = await tokens.verify(`${token}x`);
    expect(claims).toBeUndefined();
  });

  it('is unavailable without a sealing key', async () => {
    const tokens = createSatisfactionSurveyTokenIssuer({ keyring: undefined });
    expect(tokens.available).toBe(false);
    await expect(tokens.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt: new Date() })).rejects.toThrow();
  });
  it('names the signing key in the kid header and keeps verifying a link after the sealing key rotates', async () => {
    const expiresAt = FUTURE;
    const token = await issuer().issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt });
    expect(decodeProtectedHeader(token).kid).toBe('k1');
    const rotated = createSatisfactionSurveyTokenIssuer({ keyring: { activeKeyId: 'k2', keys: [{ id: 'k1', key: KEY }, { id: 'k2', key: NEXT_KEY }] } });
    expect(await rotated.verify(token)).toEqual({ status: 'active', claims: { surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt } });
    const fresh = await rotated.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt });
    expect(decodeProtectedHeader(fresh).kid).toBe('k2');
  });

  it('refuses a token whose kid names a key the keyring does not hold', async () => {
    const token = await issuer().issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt: FUTURE });
    const withoutK1 = createSatisfactionSurveyTokenIssuer({ keyring: { activeKeyId: 'k2', keys: [{ id: 'k2', key: NEXT_KEY }] } });
    expect(await withoutK1.verify(token)).toBeUndefined();
  });

  it('still verifies a link issued before tokens carried a kid', async () => {
    const derived = createSecretKey(Buffer.from(hkdfSync('sha256', KEY, 'tasuke-keyed-hash-v1', 'tasuke-satisfaction-survey-token-v1', 32)));
    const legacy = await new SignJWT({ tid: TEST_TENANT_ID })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(SURVEY)
      .setAudience(SATISFACTION_SURVEY_TOKEN_AUDIENCE)
      .setExpirationTime(FUTURE)
      .sign(derived);
    expect((await issuer().verify(legacy))?.status).toBe('active');
  });
});
