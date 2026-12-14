import { createSecretKey, hkdfSync } from 'node:crypto';
import { decodeProtectedHeader, errors, jwtVerify, SignJWT } from 'jose';
import type {
  SatisfactionSurveyTokenClaims,
  SatisfactionSurveyTokenIssuer,
  SatisfactionSurveyTokenVerification,
} from '../../application/ports/satisfaction-survey-token.js';
import type { SecretSealingConfig } from '../../../shared/infrastructure/secrets/secret-sealing.config.js';
import { isCanonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

export const SATISFACTION_SURVEY_TOKEN_AUDIENCE = 'tasuke-satisfaction-survey';
const HKDF_SALT = 'tasuke-keyed-hash-v1';
const HKDF_PURPOSE = 'tasuke-satisfaction-survey-token-v1';

function claimsOf(payload: { sub?: unknown; tid?: unknown; exp?: unknown }): SatisfactionSurveyTokenClaims | undefined {
  const surveyId = payload.sub;
  const tenantId = payload.tid;
  const exp = payload.exp;
  if (typeof surveyId !== 'string' || typeof tenantId !== 'string' || typeof exp !== 'number') return undefined;
  if (!isCanonicalUuid(surveyId) || !isCanonicalUuid(tenantId)) return undefined;
  return { surveyId, tenantId: tenantId as TenantId, expiresAt: new Date(exp * 1000) };
}

class UnavailableSatisfactionSurveyTokenIssuer implements SatisfactionSurveyTokenIssuer {
  readonly available = false;

  issue(): Promise<string> {
    return Promise.reject(new Error('Satisfaction survey tokens require a configured sealing key'));
  }

  verify(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
}

type SurveyTokenKey = ReturnType<typeof createSecretKey>;

function surveyTokenKeyOf(master: Buffer): SurveyTokenKey {
  return createSecretKey(Buffer.from(hkdfSync('sha256', master, HKDF_SALT, HKDF_PURPOSE, 32)));
}

/**
 * Signs with the key derived from the keyring's active key and names it in the `kid` header; verifies with the key the `kid` names, so the links already sent
 * (valid 14 days) keep working after the sealing key rotates. A token without a `kid` (issued before it was added) is tried against every key of the keyring.
 */
class JoseSatisfactionSurveyTokenIssuer implements SatisfactionSurveyTokenIssuer {
  readonly available = true;
  private readonly keys: ReadonlyMap<string, SurveyTokenKey>;

  constructor(
    private readonly activeKeyId: string,
    masters: readonly { readonly id: string; readonly key: Buffer }[],
  ) {
    this.keys = new Map(masters.map(({ id, key }) => [id, surveyTokenKeyOf(key)]));
  }

  async issue(input: { readonly surveyId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string> {
    return new SignJWT({ tid: input.tenantId })
      .setProtectedHeader({ alg: 'HS256', kid: this.activeKeyId })
      .setSubject(input.surveyId)
      .setAudience(SATISFACTION_SURVEY_TOKEN_AUDIENCE)
      .setExpirationTime(input.expiresAt)
      .sign(this.keys.get(this.activeKeyId) as SurveyTokenKey);
  }

  async verify(token: string): Promise<SatisfactionSurveyTokenVerification | undefined> {
    for (const key of this.candidateKeysOf(token)) {
      const verified = await this.verifyWith(token, key);
      if (verified !== undefined) return verified;
    }
    return undefined;
  }

  private candidateKeysOf(token: string): readonly SurveyTokenKey[] {
    let kid: unknown;
    try {
      kid = decodeProtectedHeader(token).kid;
    } catch {
      return [];
    }
    if (kid === undefined) {
      const active = this.keys.get(this.activeKeyId) as SurveyTokenKey;
      return [active, ...[...this.keys.values()].filter((key) => key !== active)];
    }
    const named = typeof kid === 'string' ? this.keys.get(kid) : undefined;
    return named === undefined ? [] : [named];
  }

  private async verifyWith(token: string, key: SurveyTokenKey): Promise<SatisfactionSurveyTokenVerification | undefined> {
    try {
      const { payload } = await jwtVerify(token, key, { audience: SATISFACTION_SURVEY_TOKEN_AUDIENCE, algorithms: ['HS256'] });
      const claims = claimsOf(payload);
      return claims === undefined ? undefined : { claims, status: 'active' };
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        const claims = claimsOf(error.payload);
        return claims === undefined ? undefined : { claims, status: 'expired' };
      }
      return undefined;
    }
  }
}

export function createSatisfactionSurveyTokenIssuer(config: SecretSealingConfig): SatisfactionSurveyTokenIssuer {
  const keyring = config.keyring;
  const active = keyring?.keys.find((key) => key.id === keyring.activeKeyId);
  return keyring === undefined || active === undefined ? new UnavailableSatisfactionSurveyTokenIssuer() : new JoseSatisfactionSurveyTokenIssuer(active.id, keyring.keys);
}
