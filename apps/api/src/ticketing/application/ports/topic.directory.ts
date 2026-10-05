/**
 * What the ticketing context asks of the products context about topics (ADR-0020, ADR-0027): whether a topic can be put on a
 * ticket of the product. A topic is a flat per-product list, archived (never deleted) when in use, and an archived one takes no
 * new tickets. The products context implements it.
 */
export interface TopicDirectory {
  /** The topic exists, belongs to THAT product and is active. A topic of another product is not available, however valid its id. */
  isActiveTopicOf(productId: string, topicId: string): Promise<boolean>;
}
