import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID, testTenants } from '../../../../test/support/tenant.js';
import type { OrganizationRetentionPolicy } from '../../../installation/application/attachment-retention.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AttachmentExpiryPolicy } from '../../application/attachment-expiry.js';
import type { AttachmentRetentionReader } from '../../application/ports/attachment-retention.reader.js';
import type { ExpirableTotals } from '../../domain/attachment.repository.js';
import { TicketingAttachmentExpiryPreview } from '../attachment-expiry-preview.js';
import { InstallationAttachmentRetentionReader } from '../installation-attachment-retention.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';

/** The organization's retention as installation keeps it, answering for the tenant it is read in (as the tenant-scoped store does). */
class FakeOrganizationRetention {
  readonly readIn: TenantId[] = [];
  constructor(private readonly policies: ReadonlyMap<TenantId, OrganizationRetentionPolicy>) {}

  current(): Promise<OrganizationRetentionPolicy> {
    const tenantId = testTenants.current();
    this.readIn.push(tenantId);
    return Promise.resolve(this.policies.get(tenantId) ?? { days: 90, startsFrom: 'TICKET_RESOLVED', configured: false });
  }
}

/** ADR-0072 §5: ticketing reads the policy through its own port, per organization and product (the organization's for every product today). */
describe('InstallationAttachmentRetentionReader', () => {
  const retention = new FakeOrganizationRetention(new Map([[TEST_TENANT_ID, { days: 30, startsFrom: 'UPLOADED', configured: true }]]));
  const reader: AttachmentRetentionReader = new InstallationAttachmentRetentionReader(retention, testTenants);

  it('reads the policy of the organization it is asked for, outside any request', async () => {
    expect(await reader.policyFor(TEST_TENANT_ID, PRODUCT)).toEqual({ days: 30, startsFrom: 'UPLOADED', configured: true });
    expect(await reader.policyFor(OTHER_TENANT_ID, PRODUCT)).toEqual({ days: 90, startsFrom: 'TICKET_RESOLVED', configured: false });
    expect(retention.readIn).toEqual([TEST_TENANT_ID, OTHER_TENANT_ID]);
  });

  it('answers the organization policy for every product, and for a ticket without one', async () => {
    expect(await reader.policyFor(TEST_TENANT_ID, '00000000-0000-7000-8000-0000000000b2')).toEqual(await reader.policyFor(TEST_TENANT_ID, null));
  });
});

/** ADR-0072 §10: what the «Retención de datos» page shows before a save is the same count the expiry would make. */
describe('TicketingAttachmentExpiryPreview', () => {
  it('counts through the counter the expiry uses, with the values and the instant asked', async () => {
    const asked: Array<{ policy: AttachmentExpiryPolicy; now: Date }> = [];
    const counter = {
      count: (policy: AttachmentExpiryPolicy, now: Date): Promise<ExpirableTotals> => {
        asked.push({ policy, now });
        return Promise.resolve({ count: 2, bytes: 200 });
      },
    };
    const now = new Date('2026-10-20T12:00:00.000Z');

    expect(await new TicketingAttachmentExpiryPreview(counter).countFor({ days: 7, startsFrom: 'UPLOADED' }, now)).toEqual({ count: 2, bytes: 200 });
    expect(asked).toEqual([{ policy: { days: 7, startsFrom: 'UPLOADED' }, now }]);
  });
});
