/**
 * What the ticketing context asks of the products context about tags (ADR-0091 §1-§2): which tags may be put on a ticket of the product. A product has one catalog of tags; a tag
 * is archived (never deleted) when in use, and an archived one is not added to a ticket, though a ticket that has it keeps it until it is removed. The products context implements it.
 */
export interface TagDirectory {
  /**
   * Which of those tags are ACTIVE tags of THAT product. An archived tag, another product's and an unknown one are left out, however valid their ids; an id that is not one never
   * reaches a store.
   */
  activeTagsOf(productId: string, tagIds: readonly string[]): Promise<ReadonlySet<string>>;
}
