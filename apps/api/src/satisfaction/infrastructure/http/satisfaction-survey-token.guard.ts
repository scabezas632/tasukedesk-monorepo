import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { TENANT_CONTEXT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { SATISFACTION_SURVEY_TOKEN } from '../../satisfaction.tokens.js';
import type { SatisfactionSurveyTokenIssuer } from '../../application/ports/satisfaction-survey-token.js';
import {
  SATISFACTION_SURVEY_CLAIMS_KEY,
  SATISFACTION_SURVEY_TOKEN_STATUS_KEY,
  type SatisfactionSurveyHttpRequest,
} from './satisfaction-survey-request.js';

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
    const bag = request as Record<string, unknown>;
    if (raw === undefined || raw === '') {
      delete bag[SATISFACTION_SURVEY_CLAIMS_KEY];
      delete bag[SATISFACTION_SURVEY_TOKEN_STATUS_KEY];
      return true;
    }
    // Express already decodes route params; a second decodeURIComponent can throw URIError.
    const verified = await this.tokens.verify(raw);
    if (verified === undefined) {
      delete bag[SATISFACTION_SURVEY_CLAIMS_KEY];
      delete bag[SATISFACTION_SURVEY_TOKEN_STATUS_KEY];
      return true;
    }
    bag[SATISFACTION_SURVEY_CLAIMS_KEY] = verified.claims;
    bag[SATISFACTION_SURVEY_TOKEN_STATUS_KEY] = verified.status;
    this.tenants.set(verified.claims.tenantId);
    return true;
  }
}
