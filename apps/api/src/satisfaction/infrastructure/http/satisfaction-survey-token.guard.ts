import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { TENANT_CONTEXT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { SATISFACTION_SURVEY_TOKEN } from '../../satisfaction.tokens.js';
import type { SatisfactionSurveyTokenClaims, SatisfactionSurveyTokenIssuer } from '../../application/ports/satisfaction-survey-token.js';
import { SATISFACTION_SURVEY_CLAIMS_KEY, type SatisfactionSurveyHttpRequest } from './satisfaction-survey-request.js';

/** Verifies the survey token, stamps the tenant, and attaches claims (ADR-0086 §3). Invalid tokens still reach the handler as `undefined` claims (generic invalid page). */
@Injectable()
export class SatisfactionSurveyTokenGuard implements CanActivate {
  constructor(
    @Inject(SATISFACTION_SURVEY_TOKEN) private readonly tokens: SatisfactionSurveyTokenIssuer,
    @Inject(TENANT_CONTEXT) private readonly tenants: TenantContext,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SatisfactionSurveyHttpRequest & { params?: { token?: string } }>();
    const raw = request.params?.token;
    if (raw === undefined || raw === '') {
      delete (request as Record<string, unknown>)[SATISFACTION_SURVEY_CLAIMS_KEY];
      return true;
    }
    const token = decodeURIComponent(raw);
    const claims = await this.tokens.verify(token);
    const bag = request as Record<string, SatisfactionSurveyTokenClaims | undefined>;
    bag[SATISFACTION_SURVEY_CLAIMS_KEY] = claims;
    if (claims !== undefined) this.tenants.set(claims.tenantId);
    return true;
  }
}
