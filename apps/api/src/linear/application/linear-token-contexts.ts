import type { TenantId } from '../../shared/kernel/tenant-id.js';

/**
 * The contexts the tokens of an organization's Linear connection are sealed for (ADR-0046 §4, ADR-0124 §1): the organization and what the token is. A sealed
 * token copied to another organization, or used as the other token, does not open.
 */
export const linearAccessTokenContext = (tenantId: TenantId | string): string => `linear:${tenantId}:access-token`;
export const linearRefreshTokenContext = (tenantId: TenantId | string): string => `linear:${tenantId}:refresh-token`;

/** The context of the PKCE verifier of a connection attempt: the attempt it belongs to (its state digest). */
export const linearVerifierContext = (stateHash: string): string => `linear-connection:${stateHash}:code-verifier`;
