import { z } from 'zod';

const id = z.uuid();
/** 2 to 5 uppercase letters, `TRI` reserved for triage tickets (ADR-0018). */
const prefix = z.string().regex(/^[A-Z]{2,5}$/).refine((value) => value !== 'TRI');
/** The rung of the support chain (ADR-0019): an integer from 1, where 1 is the help desk. */
const level = z.number().int().min(1);

/**
 * Payload contract of the products events (outbox, ADR-0021). Strict on purpose: a key that is not listed here, such
 * as a product or team name (free text chosen by an admin), makes the outbox mapper refuse the event (golden rule 7).
 */
export const productsEventSchemas = {
  'products.product-created': z.strictObject({ productId: id, prefix }),
  'products.team-created': z.strictObject({ teamId: id, productId: id, level }),
  'products.team-level-changed': z.strictObject({ teamId: id, productId: id, from: level, to: level }),
  'products.team-member-added': z.strictObject({ teamId: id, productId: id, agentId: id }),
  'products.team-member-removed': z.strictObject({ teamId: id, productId: id, agentId: id }),
  /** ADR-0023: the issuer, the key set URL and the algorithms are configuration; the audit trail keeps who changed them and when, not what they are. */
  'products.customer-identity-configured': z.strictObject({ productId: id }),
  /** ADR-0048 §8: a PRODUCT_ADMIN changed how the replies of the product leave (window, sender name, signature, language): that it changed, never what it is. */
  'products.reply-settings-configured': z.strictObject({ productId: id }),
  /** ADR-0050 §1: a PRODUCT_ADMIN changed the acknowledgement of new e-mail tickets (on/off, template): that it changed, never the text. */
  'products.acknowledgement-configured': z.strictObject({ productId: id }),
  /** ADR-0053 §1: a PRODUCT_ADMIN changed the notice to the customer of an escalated ticket (on/off, template): that it changed, never the text. */
  'products.escalation-notice-configured': z.strictObject({ productId: id }),
  /** ADR-0058: a PRODUCT_ADMIN changed the SLA of the product (on/off, calendar, targets, ON_HOLD pause): that it changed, never what it is. */
  'products.sla-configured': z.strictObject({ productId: id }),
} as const;
