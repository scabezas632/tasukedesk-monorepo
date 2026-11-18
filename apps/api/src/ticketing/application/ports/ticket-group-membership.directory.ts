/**
 * ADR-0116 §9, §13: whether a product is a member of a product group NOW. A ticket that entered through a group is moved, or split into another product, only to a
 * current member of THAT group (its `groupId`). The products context implements it over its groups; ticketing never imports its domain. A deleted group has
 * no members, and a value that is not an id is no group and no product.
 */
export interface TicketGroupMembershipDirectory {
  isMember(groupId: string, productId: string): Promise<boolean>;
  /** ADR-0116 §9: every current member of the group, in canonical form: the products whose tickets its customer reaches («Mis consultas»). */
  membersOf(groupId: string): Promise<readonly string[]>;
}
