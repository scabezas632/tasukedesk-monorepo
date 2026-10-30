import { z } from 'zod';

const id = z.uuid();

/**
 * Payload contract of the tag catalog events of the products context (outbox, ADR-0021, ADR-0091 §1). Strict on purpose: a tag name is free text chosen by
 * a product admin, so a key that is not listed here makes the outbox mapper refuse the event (golden rule 7). Ids only.
 */
export const productsTagEventSchemas = {
  'products.tag-added': z.strictObject({ productId: id, tagId: id }),
  'products.tag-renamed': z.strictObject({ productId: id, tagId: id }),
  'products.tag-recolored': z.strictObject({ productId: id, tagId: id }),
  'products.tag-archived': z.strictObject({ productId: id, tagId: id }),
  'products.tag-restored': z.strictObject({ productId: id, tagId: id }),
} as const;
