/** What canned-responses asks of the products context about topics (ADR-0042, ADR-0078 §6); products implements it. */
export interface CannedResponseTopicDirectory {
  /** Whether every id is an ACTIVE topic of the product's tree. True for none. */
  areActiveTopicsOf(productId: string, topicIds: readonly string[]): Promise<boolean>;
  /** ADR-0078 §6: the topic and its ancestors in the product's tree, the topic first: the replies with any of them come first in the picker. Empty for an unknown topic. */
  lineageOf(productId: string, topicId: string): Promise<readonly string[]>;
}
