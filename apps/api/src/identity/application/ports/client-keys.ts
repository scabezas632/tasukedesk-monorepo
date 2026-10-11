import type { Result } from '../../../shared/kernel/result.js';
import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { UnpublishedClientKey } from '../../domain/oidc-settings.js';

/** Where the private key of a client key is bound: the provider (organization and slug) and the key itself. */
export const clientKeyContextOf = (tenantId: TenantId, slug: string, kid: string): string => `identity-provider:${tenantId}:${slug}:client-key:${kid}`;

/**
 * Generates the key pair Tasuke signs its client assertions with (`private_key_jwt`, RFC 7523, ADR-0046 §3): the public half as a JWK to publish, the private half sealed at
 * once (it never leaves the adapter in the clear). Refused without a master key.
 */
export interface ClientKeyFactory {
  create(owner: { readonly tenantId: TenantId; readonly slug: string }, createdAt: Date): Promise<Result<UnpublishedClientKey, SecretSealingNotConfiguredError>>;
}
