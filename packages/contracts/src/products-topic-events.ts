import { z } from 'zod';

const id = z.uuid();

/**
 * Payload contract of the topic events of the products context (outbox, ADR-0021). Strict on purpose: a topic name is
 * free text chosen by a product admin, so a key that is not listed here makes the outbox mapper refuse the event
 * (golden rule 7).
 */
export const productsTopicEventSchemas = {
  'products.topic-added': z.strictObject({ productId: id, topicId: id }),
  'products.topic-renamed': z.strictObject({ productId: id, topicId: id }),
  'products.topic-archived': z.strictObject({ productId: id, topicId: id }),
} as const;
