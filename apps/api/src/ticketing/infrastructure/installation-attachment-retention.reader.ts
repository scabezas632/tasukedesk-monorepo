import type { OrganizationAttachmentRetention } from '../../installation/application/attachment-retention.js';
import type { RetentionStartsFrom } from '../../installation/application/ports/retention-settings.js';
import type { TenantContext } from '../../shared/infrastructure/tenancy/tenant-context.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { AttachmentRetentionStart } from '../domain/attachment.js';
import type { AttachmentRetentionPolicy, AttachmentRetentionReader } from '../application/ports/attachment-retention.reader.js';

const startOf = (startsFrom: RetentionStartsFrom): AttachmentRetentionStart => {
  switch (startsFrom) {
    case 'TICKET_RESOLVED':
      return AttachmentRetentionStart.TICKET_RESOLVED;
    case 'UPLOADED':
      return AttachmentRetentionStart.UPLOADED;
  }
};

/**
 * `AttachmentRetentionReader` over installation's `OrganizationAttachmentRetention`, read inside the organization asked for (its store is tenant-scoped), so a
 * task of the scheduler may ask for any organization. Every product gets the organization's policy (ADR-0072 §5: no per-product exception yet).
 */
export class InstallationAttachmentRetentionReader implements AttachmentRetentionReader {
  constructor(
    private readonly retention: Pick<OrganizationAttachmentRetention, 'current'>,
    private readonly tenants: Pick<TenantContext, 'run'>,
  ) {}

  /** The product is not read yet: every product follows the organization's policy. */
  async policyFor(tenantId: TenantId): Promise<AttachmentRetentionPolicy> {
    const policy = await this.tenants.run(tenantId, () => this.retention.current());
    return { days: policy.days, startsFrom: startOf(policy.startsFrom), configured: policy.configured };
  }
}
