import { createPublicLinkTokens } from '../../../shared/infrastructure/links/public-link-token.js';
import type { SecretSealingConfig } from '../../../shared/infrastructure/secrets/secret-sealing.config.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { FieldRequestClaims } from '../../application/field-request-access.js';

export const FIELD_REQUEST_TOKEN_AUDIENCE = 'tasuke-field-request';
const PURPOSE = 'tasuke-field-request-token-v1';

/** ADR-0145 §9: the token of the link of a request: one request of one organization, with its own audience and its own derived key. */
export interface FieldRequestTokens {
  readonly available: boolean;
  issue(input: { readonly requestId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string>;
  /** `undefined` for an expired token as for a forged one: the page says the same of both. */
  verify(token: string): Promise<FieldRequestClaims | undefined>;
}

export function createFieldRequestTokens(config: SecretSealingConfig): FieldRequestTokens {
  const tokens = createPublicLinkTokens(config, { audience: FIELD_REQUEST_TOKEN_AUDIENCE, purpose: PURPOSE });
  return {
    available: tokens.available,
    issue: ({ requestId, tenantId, expiresAt }) => tokens.issue({ subject: requestId, tenantId, expiresAt }),
    verify: async (token) => {
      const verified = await tokens.verify(token);
      return verified?.status === 'active' ? { requestId: verified.claims.subject, tenantId: verified.claims.tenantId } : undefined;
    },
  };
}
