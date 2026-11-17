import { z } from 'zod';

const id = z.uuid();
/** The parent of a topic: another topic of the same tree, or `null` for a root (ADR-0042). */
const parent = id.nullable();

/**
 * Payload contract of the topic events of the products context (outbox, ADR-0021). Strict on purpose: a topic name is
 * free text chosen by a product admin, so a key that is not listed here makes the outbox mapper refuse the event
 * (golden rule 7). The topics of a product are one tree (ADR-0042): the events say where a topic hangs, by ids only.
 */
export const productsTopicEventSchemas = {
  'products.topic-added': z.strictObject({ productId: id, topicId: id, parentTopicId: parent }),
  'products.topic-renamed': z.strictObject({ productId: id, topicId: id }),
  'products.topic-moved': z.strictObject({ productId: id, topicId: id, fromParentTopicId: parent, toParentTopicId: parent }),
  'products.topic-archived': z.strictObject({ productId: id, topicId: id }),
  'products.topic-restored': z.strictObject({ productId: id, topicId: id }),
  /** ADR-0115 §2: a topic no ticket had, removed with the parent it hung from (`null`: a root). */
  'products.topic-deleted': z.strictObject({ productId: id, topicId: id, parentTopicId: parent }),
} as const;
