/**
 * ADR-0116 §13: the products that are members of a product group now, in no particular order; none for a group that does not exist (or was deleted) and for a
 * value that is not an id. Only ids: nothing else of the group (its name, its aliases or its customer identity).
 */
export interface ProductGroupMembershipReader {
  membersOf(groupId: string): Promise<readonly string[]>;
}
