/**
 * ADR-0115 §1-2: how many tickets have a topic today (`topicId`), in any state and category: a topic some ticket has is not deleted. Counted up to `limit`, so a
 * topic of many tickets costs no more than `limit` index keys.
 *
 * The ticketing context implements it (`TicketTopicUsageReader`, bound through its `TicketStoreModule`): products never reads tickets itself. Ids are canonical
 * text; a value that is not an id counts nothing.
 */
export interface TopicTicketUsageReader {
  countWithTopic(productId: string, topicId: string, limit: number): Promise<number>;
}
