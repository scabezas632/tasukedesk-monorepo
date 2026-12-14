import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { createSatisfactionSurveyTokenIssuer } from '../../../../satisfaction/infrastructure/crypto/jose-satisfaction-survey-token.js';
import { createFieldRequestTokens } from '../field-request-tokens.js';

const REQUEST = '00000000-0000-7000-8000-0000000000e1';
const config = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
const expiresAt = new Date('2099-01-01T00:00:00.000Z');

describe('the token of a field request (ADR-0145 §9)', () => {
  it('names one request of one organization', async () => {
    const tokens = createFieldRequestTokens(config);
    expect(tokens.available).toBe(true);
    const token = await tokens.issue({ requestId: REQUEST, tenantId: TEST_TENANT_ID, expiresAt });
    expect(await tokens.verify(token)).toEqual({ requestId: REQUEST, tenantId: TEST_TENANT_ID });
  });

  it('answers nothing for an expired one, as for a forged one', async () => {
    const tokens = createFieldRequestTokens(config);
    expect(await tokens.verify(await tokens.issue({ requestId: REQUEST, tenantId: TEST_TENANT_ID, expiresAt: new Date('2020-01-01T00:00:00.000Z') }))).toBeUndefined();
    expect(await tokens.verify('nope')).toBeUndefined();
  });

  it('is never interchangeable with the token of a survey, which the same key signs', async () => {
    const fields = createFieldRequestTokens(config);
    const surveys = createSatisfactionSurveyTokenIssuer(config);
    expect(await fields.verify(await surveys.issue({ surveyId: REQUEST, tenantId: TEST_TENANT_ID, expiresAt }))).toBeUndefined();
    expect(await surveys.verify(await fields.issue({ requestId: REQUEST, tenantId: TEST_TENANT_ID, expiresAt }))).toBeUndefined();
  });
});
