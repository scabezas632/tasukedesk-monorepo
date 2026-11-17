import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketGroupMembershipDirectory } from '../../../ticketing/application/ports/ticket-group-membership.directory.js';
import type { ProductGroupMembershipReader } from '../../application/ports/product-group-membership.reader.js';
import type { ProductGroupDoc } from './product-group.schema.js';

/** What is read of a group: its members. Never its name, its aliases or its customer identity. */
export const GROUP_MEMBERSHIP_PROJECTION = { members: 1 } as const;

/**
 * ADR-0116 §13: the current members of a product group, read by its id in the tenant of the request (the TenantScopedCollection stamps it; the
 * `{ tenantId, _id }` index answers it). A deleted group is removed from the collection, so it has none; a value that is not an id never reaches the store.
 */
export class MongoGroupMembershipDirectory implements TicketGroupMembershipDirectory, ProductGroupMembershipReader {
  constructor(private readonly groups: TenantScopedCollection<ProductGroupDoc>) {}

  async membersOf(groupId: string): Promise<readonly string[]> {
    const id = canonicalUuid(groupId);
    if (id === undefined) return [];
    const doc = await this.groups.findOne({ _id: toBinary(id) }, { projection: GROUP_MEMBERSHIP_PROJECTION });
    return (doc?.members ?? []).map(fromBinary);
  }

  async isMember(groupId: string, productId: string): Promise<boolean> {
    const id = canonicalUuid(productId);
    return id !== undefined && (await this.membersOf(groupId)).includes(id);
  }
}
