import { z } from 'zod';

const id = z.uuid();
/** The fixed categories of a status (ADR-0002). Kept equal to the API's `STATUS_CATEGORIES` by a test there. */
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);

/**
 * Payload contract of the status events of the products context (outbox, ADR-0021). Strict on purpose: a status name
 * is free text chosen by a product admin, so a key that is not listed here makes the outbox mapper refuse the event
 * (golden rule 7).
 */
export const productsStatusEventSchemas = {
  'products.status-catalog-seeded': z.strictObject({ productId: id, count: z.number().int().min(1) }),
  'products.status-added': z.strictObject({ productId: id, statusId: id, statusCategory }),
  'products.status-renamed': z.strictObject({ productId: id, statusId: id }),
  'products.status-archived': z.strictObject({ productId: id, statusId: id, statusCategory }),
  'products.default-new-status-changed': z.strictObject({ productId: id, from: id, to: id }),
} as const;
