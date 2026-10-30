import { z } from 'zod';

const id = z.uuid();

/**
 * Payload contract of the tag catalog events of the products context (outbox, ADR-0021, ADR-0091 §1, §3). Strict on purpose: a tag name is free text chosen by
 * a product admin, so a key that is not listed here makes the outbox mapper refuse the event (golden rule 7). Ids only.
 */
export const productsTagEventSchemas = {
  'products.tag-added': z.strictObject({ productId: id, tagId: id }),
  'products.tag-renamed': z.strictObject({ productId: id, tagId: id }),
  'products.tag-recolored': z.strictObject({ productId: id, tagId: id }),
  'products.tag-archived': z.strictObject({ productId: id, tagId: id }),
  'products.tag-restored': z.strictObject({ productId: id, tagId: id }),
  /** ADR-0091 §3: the whole current set of tags of a company in a product (not the difference), so a repeated or late event converges. At most 50. */
  'products.company-tags-changed': z.strictObject({ companyId: id, productId: id, tagIds: z.array(id).max(50) }),
} as const;
