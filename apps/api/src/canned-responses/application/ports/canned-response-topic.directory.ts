/** What canned-responses asks of the products context about topics (ADR-0042, ADR-0078 §6); products implements it. */
export interface CannedResponseTopicDirectory {
  /** Whether every id is an ACTIVE topic of the product's tree. True for none. */
  areActiveTopicsOf(productId: string, topicIds: readonly string[]): Promise<boolean>;
}
