import type { ProductGroupMembershipReader } from '../../src/products/application/ports/product-group-membership.reader.js';
import type { TicketGroupMembershipDirectory } from '../../src/ticketing/application/ports/ticket-group-membership.directory.js';

/** Same contract as the Mongo adapter: the current members of each group, by id; it records what it was asked. */
export class InMemoryGroupMembershipDirectory implements TicketGroupMembershipDirectory, ProductGroupMembershipReader {
  private readonly groups = new Map<string, Set<string>>();
  readonly asked: { groupId: string; productId?: string }[] = [];

  add(groupId: string, ...productIds: readonly string[]): void {
    const members = this.groups.get(groupId) ?? new Set<string>();
    for (const productId of productIds) members.add(productId);
    this.groups.set(groupId, members);
  }

  remove(groupId: string, productId: string): void {
    this.groups.get(groupId)?.delete(productId);
  }

  isMember(groupId: string, productId: string): Promise<boolean> {
    this.asked.push({ groupId, productId });
    return Promise.resolve(this.groups.get(groupId)?.has(productId) ?? false);
  }

  membersOf(groupId: string): Promise<readonly string[]> {
    this.asked.push({ groupId });
    return Promise.resolve([...(this.groups.get(groupId) ?? [])]);
  }
}
