import type { TenantId } from '../../shared/kernel/tenant-id.js';

/** A verified identity, as the budget of its sign-ins counts it: the organization of the attempt, the provider's slug and the subject at that provider. */
export interface BudgetedIdentity {
  readonly tenantId: TenantId;
  readonly provider: string;
  readonly subject: string;
}

/**
 * ADR-0046 §6: the key of the budget each verified identity spends, the same for every way in (the token exchange, the BFF session, the OIDC code flow) and for
 * linking that identity to another agent (ADR-0102 §4.4), so no path gives an identity a second budget. Neither a tenant id nor a provider slug has a `:`, and the
 * subject comes last, so the key is unambiguous.
 */
export function identityBudgetKey(identity: BudgetedIdentity): string {
  return `${identity.tenantId}:${identity.provider}:${identity.subject}`;
}
