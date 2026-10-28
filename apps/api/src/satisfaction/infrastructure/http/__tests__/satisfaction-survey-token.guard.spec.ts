import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import type { SatisfactionSurveyTokenIssuer } from '../../../application/ports/satisfaction-survey-token.js';
import { SatisfactionSurveyTokenGuard } from '../satisfaction-survey-token.guard.js';
import { SATISFACTION_SURVEY_CLAIMS_KEY, SATISFACTION_SURVEY_TOKEN_STATUS_KEY } from '../satisfaction-survey-request.js';

describe('SatisfactionSurveyTokenGuard', () => {
  it('uses the route param as-is and does not throw on percent sequences', async () => {
    const tenants = new TenantContext();
    const token = 'eyJhbG.test';
    const tokens: SatisfactionSurveyTokenIssuer = {
      available: true,
      issue: vi.fn(),
      verify: (value: string) =>
        Promise.resolve(
          value === token
            ? { status: 'active' as const, claims: { surveyId: '00000000-0000-7000-8000-0000000000f1', tenantId: TEST_TENANT_ID, expiresAt: new Date() } }
            : undefined,
        ),
    };
    const guard = new SatisfactionSurveyTokenGuard(tokens, tenants);
    const request: Record<string, unknown> = { params: { token: 'bad%ZZ' } };
    await tenants.open(async () => {
      await guard.canActivate({
        switchToHttp: () => ({ getRequest: () => request }),
      } as never);
      expect(request[SATISFACTION_SURVEY_CLAIMS_KEY]).toBeUndefined();
    });
    request.params = { token };
    await tenants.open(async () => {
      await guard.canActivate({
        switchToHttp: () => ({ getRequest: () => request }),
      } as never);
      expect(request[SATISFACTION_SURVEY_TOKEN_STATUS_KEY]).toBe('active');
      expect(tenants.current()).toBe(TEST_TENANT_ID);
    });
  });
});
