import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { CustomerIdentityLookup } from './ports/customer-identity.lookup.js';
import type { CustomerIdentityConfig, CustomerIdentityOwner } from './ports/customer-token.verifier.js';
import type { PortalSecrets } from './ports/portal-tokens.js';

export type PortalIdentityLookup = Pick<CustomerIdentityLookup, 'findByProductKey' | 'findByGroupKey'>;

/** How the owner of a portal signs its customers now. */
export interface PortalIdentity {
  readonly tenantId: TenantId;
  readonly config: CustomerIdentityConfig;
  /** Other once its issuer or its keys are others (ADR-0176 §5); the same when only the sites of its widget change. */
  readonly print: string;
}

/** `None` when it does not say, or is no longer there. */
export async function portalIdentityOf(identities: PortalIdentityLookup, secrets: Pick<PortalSecrets, 'digest'>, owner: CustomerIdentityOwner): Promise<Option<PortalIdentity>> {
  const found = owner.productId === undefined ? await identities.findByGroupKey(owner.groupId) : await identities.findByProductKey(owner.productId);
  if (found.isNone()) return None;
  const { tenantId, config } = found.unwrap();
  if (config === null) return None;
  const { issuer, jwksUri, publicKeys, algorithms } = config;
  return Some({ tenantId, config, print: secrets.digest(JSON.stringify([issuer, jwksUri, publicKeys, algorithms])) });
}
