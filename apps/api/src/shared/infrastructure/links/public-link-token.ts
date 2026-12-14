import { createSecretKey, hkdfSync } from 'node:crypto';
import { decodeProtectedHeader, errors, jwtVerify, SignJWT } from 'jose';
import type { TenantId } from '../../kernel/tenant-id.js';
import { isCanonicalUuid } from '../../kernel/uuid.js';
import type { SecretSealingConfig } from '../secrets/secret-sealing.config.js';

/** What the token of a public link says: one row (`subject`) of one organization, until an instant. Never who the customer is (golden rule 10). */
export interface PublicLinkClaims {
  readonly subject: string;
  readonly tenantId: TenantId;
  readonly expiresAt: Date;
}

export interface PublicLinkVerification {
  readonly claims: PublicLinkClaims;
  readonly status: 'active' | 'expired';
}

/** One kind of link: its audience and the purpose its key is derived for. Both differ between kinds, so the token of one is never valid for another. */
export interface PublicLinkScope {
  readonly audience: string;
  readonly purpose: string;
}

export interface PublicLinkTokens {
  /** `false` without a sealing key: nothing can be signed, so no link is sent. */
  readonly available: boolean;
  issue(claims: PublicLinkClaims): Promise<string>;
  /** `undefined` for a token that was never valid; `expired` for one that was. */
  verify(token: string): Promise<PublicLinkVerification | undefined>;
}

type LinkKey = ReturnType<typeof createSecretKey>;

const HKDF_SALT = 'tasuke-keyed-hash-v1';
const ALGORITHM = 'HS256';

function claimsOf(payload: { sub?: unknown; tid?: unknown; exp?: unknown }): PublicLinkClaims | undefined {
  const { sub: subject, tid: tenantId, exp } = payload;
  if (typeof subject !== 'string' || typeof tenantId !== 'string' || typeof exp !== 'number') return undefined;
  if (!isCanonicalUuid(subject) || !isCanonicalUuid(tenantId)) return undefined;
  return { subject, tenantId: tenantId as TenantId, expiresAt: new Date(exp * 1000) };
}

class UnavailablePublicLinkTokens implements PublicLinkTokens {
  readonly available = false;

  issue(): Promise<string> {
    return Promise.reject(new Error('The tokens of public links require a configured sealing key'));
  }

  verify(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
}

/**
 * Signs with the key derived from the keyring's active key and names it in the `kid` header; verifies with the key the `kid` names, so the links already sent
 * keep working after the sealing key rotates. A token without a `kid` (a survey's, issued before it was added) is tried against every key of the keyring.
 */
class JosePublicLinkTokens implements PublicLinkTokens {
  readonly available = true;
  private readonly keys: ReadonlyMap<string, LinkKey>;

  constructor(
    private readonly scope: PublicLinkScope,
    private readonly activeKeyId: string,
    masters: readonly { readonly id: string; readonly key: Buffer }[],
  ) {
    this.keys = new Map(masters.map(({ id, key }) => [id, createSecretKey(Buffer.from(hkdfSync('sha256', key, HKDF_SALT, scope.purpose, 32)))]));
  }

  issue(claims: PublicLinkClaims): Promise<string> {
    return new SignJWT({ tid: claims.tenantId })
      .setProtectedHeader({ alg: ALGORITHM, kid: this.activeKeyId })
      .setSubject(claims.subject)
      .setAudience(this.scope.audience)
      .setExpirationTime(claims.expiresAt)
      .sign(this.keys.get(this.activeKeyId) as LinkKey);
  }

  async verify(token: string): Promise<PublicLinkVerification | undefined> {
    for (const key of this.candidateKeysOf(token)) {
      const verified = await this.verifyWith(token, key);
      if (verified !== undefined) return verified;
    }
    return undefined;
  }

  private candidateKeysOf(token: string): readonly LinkKey[] {
    let kid: unknown;
    try {
      kid = decodeProtectedHeader(token).kid;
    } catch {
      return [];
    }
    if (kid === undefined) {
      const active = this.keys.get(this.activeKeyId) as LinkKey;
      return [active, ...[...this.keys.values()].filter((key) => key !== active)];
    }
    const named = typeof kid === 'string' ? this.keys.get(kid) : undefined;
    return named === undefined ? [] : [named];
  }

  private async verifyWith(token: string, key: LinkKey): Promise<PublicLinkVerification | undefined> {
    try {
      const { payload } = await jwtVerify(token, key, { audience: this.scope.audience, algorithms: [ALGORITHM] });
      const claims = claimsOf(payload);
      return claims === undefined ? undefined : { claims, status: 'active' };
    } catch (error) {
      if (!(error instanceof errors.JWTExpired)) return undefined;
      const claims = claimsOf(error.payload);
      return claims === undefined ? undefined : { claims, status: 'expired' };
    }
  }
}

/** The tokens of one kind of public link: signed with a key derived from the sealing key (ADR-0052), so nothing about them is stored. */
export function createPublicLinkTokens(config: SecretSealingConfig, scope: PublicLinkScope): PublicLinkTokens {
  const keyring = config.keyring;
  const active = keyring?.keys.find((key) => key.id === keyring.activeKeyId);
  return keyring === undefined || active === undefined ? new UnavailablePublicLinkTokens() : new JosePublicLinkTokens(scope, active.id, keyring.keys);
}
