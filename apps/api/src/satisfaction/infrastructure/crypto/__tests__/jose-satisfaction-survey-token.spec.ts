import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { createSatisfactionSurveyTokenIssuer } from '../jose-satisfaction-survey-token.js';

const SURVEY = '00000000-0000-7000-8000-0000000000f1';
const KEY = randomBytes(32);

describe('JoseSatisfactionSurveyTokenIssuer (ADR-0086 §3)', () => {
  const issuer = () =>
    createSatisfactionSurveyTokenIssuer({ keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: KEY }] } });

  it('issues and verifies a token for one survey until expiry', async () => {
    const expiresAt = new Date('2026-11-10T12:00:00.000Z');
    const tokens = issuer();
    const token = await tokens.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt });
    const claims = await tokens.verify(token);
    expect(claims).toEqual({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt });
  });

  it('refuses a tampered token', async () => {
    const tokens = issuer();
    const token = await tokens.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-11-10T12:00:00.000Z') });
    const claims = await tokens.verify(`${token}x`);
    expect(claims).toBeUndefined();
  });

  it('is unavailable without a sealing key', async () => {
    const tokens = createSatisfactionSurveyTokenIssuer({ keyring: undefined });
    expect(tokens.available).toBe(false);
    await expect(tokens.issue({ surveyId: SURVEY, tenantId: TEST_TENANT_ID, expiresAt: new Date() })).rejects.toThrow();
  });
});
