import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AttachmentExpiryPolicy } from '../attachment-expiry.js';

/** The retention that rules the files of a product: its days and mode, and whether an administrator saved it (without a save the expiry only reports, §10). */
export interface AttachmentRetentionPolicy extends AttachmentExpiryPolicy {
  readonly configured: boolean;
}

/**
 * Asked of the installation context (ADR-0072 §5): the retention policy of a product of an organization. The organization's value for every product today;
 * the product is in the signature so that a per-product exception needs no change here. Read on every run (never cached); ticketing never imports
 * installation's store.
 */
export interface AttachmentRetentionReader {
  policyFor(tenantId: TenantId, productId: string | null): Promise<AttachmentRetentionPolicy>;
}
