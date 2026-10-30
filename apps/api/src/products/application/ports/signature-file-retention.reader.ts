import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** What rules the purge of a product's detached signature files: the organization's «Conservar los adjuntos» days, and whether an administrator saved them. */
export interface SignatureFileRetentionPolicy {
  /** ADR-0072 §5: 7 to 3 650, 90 by default. Counted from the file's detachment (its start mode, §6, is the tickets'). */
  readonly days: number;
  /** ADR-0072 §10: without a save the purge only reports. */
  readonly configured: boolean;
}

/**
 * Asked of the installation context (ADR-0072 §5), read on every run and never cached: the same reader the expiry of the ticket attachments asks, bound in
 * `ProductsHttpModule`. The product is in the signature for the per-product exceptions the ADR leaves room for; `null` asks for the organization's value.
 */
export interface SignatureFileRetentionReader {
  policyFor(tenantId: TenantId, productId: string | null): Promise<SignatureFileRetentionPolicy>;
}
