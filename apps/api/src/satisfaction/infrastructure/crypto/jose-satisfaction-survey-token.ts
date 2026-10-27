import { createSecretKey, hkdfSync } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { SatisfactionSurveyTokenClaims, SatisfactionSurveyTokenIssuer } from '../../application/ports/satisfaction-survey-token.js';
import type { SecretSealingConfig } from '../../../shared/infrastructure/secrets/secret-sealing.config.js';
import { isCanonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

export const SATISFACTION_SURVEY_TOKEN_AUDIENCE = 'tasuke-satisfaction-survey';
const HKDF_SALT = 'tasuke-keyed-hash-v1';
const HKDF_PURPOSE = 'tasuke-satisfaction-survey-token-v1';

class UnavailableSatisfactionSurveyTokenIssuer implements SatisfactionSurveyTokenIssuer {
  readonly available = false;

  async issue(): Promise<string> {
    throw new Error('Satisfaction survey tokens require a configured sealing key');
  }

  async verify(): Promise<undefined> {
    return undefined;
  }
}

class JoseSatisfactionSurveyTokenIssuer implements SatisfactionSurveyTokenIssuer {
  readonly available = true;
  private readonly key: ReturnType<typeof createSecretKey>;

  constructor(master: Buffer) {
    const derived = Buffer.from(hkdfSync('sha256', master, HKDF_SALT, HKDF_PURPOSE, 32));
    this.key = createSecretKey(derived);
  }

  async issue(input: { readonly surveyId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string> {
    return new SignJWT({ tid: input.tenantId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(input.surveyId)
      .setAudience(SATISFACTION_SURVEY_TOKEN_AUDIENCE)
      .setExpirationTime(input.expiresAt)
      .sign(this.key);
  }

  async verify(token: string): Promise<SatisfactionSurveyTokenClaims | undefined> {
    try {
      const { payload } = await jwtVerify(token, this.key, { audience: SATISFACTION_SURVEY_TOKEN_AUDIENCE, algorithms: ['HS256'] });
      const surveyId = payload.sub;
      const tenantId = payload.tid;
      const exp = payload.exp;
      if (typeof surveyId !== 'string' || typeof tenantId !== 'string' || typeof exp !== 'number') return undefined;
      if (!isCanonicalUuid(surveyId) || !isCanonicalUuid(tenantId)) return undefined;
      return { surveyId, tenantId: tenantId as TenantId, expiresAt: new Date(exp * 1000) };
    } catch {
      return undefined;
    }
  }
}

export function createSatisfactionSurveyTokenIssuer(config: SecretSealingConfig): SatisfactionSurveyTokenIssuer {
  const active = config.keyring?.keys.find((key) => key.id === config.keyring?.activeKeyId);
  return active === undefined ? new UnavailableSatisfactionSurveyTokenIssuer() : new JoseSatisfactionSurveyTokenIssuer(active.key);
}
