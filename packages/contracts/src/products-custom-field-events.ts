import { z } from 'zod';

const id = z.uuid();
const rule = z.enum(['HIDDEN', 'OPTIONAL', 'REQUIRED']);

/**
 * Payload contract of the custom field events of the products context (outbox, ADR-0021, ADR-0118 §2). Strict on purpose: a label, a help text or an option is free text
 * chosen by a product admin, so a key that is not listed here makes the outbox mapper refuse the event (golden rule 7). Ids and fixed codes only.
 */
export const productsCustomFieldEventSchemas = {
  'products.custom-field-added': z.strictObject({
    productId: id,
    fieldId: id,
    fieldType: z.enum(['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT']),
    fill: z.enum(['MANUAL', 'SUGGESTED', 'CONTEXT']),
    source: z.enum(['STATIC', 'HOST']),
    /** Exactly for a `CONTEXT` field (§8); `null` for every other. */
    trust: z.enum(['PAGE', 'TOKEN']).nullable(),
  }),
  'products.custom-field-changed': z.strictObject({ productId: id, fieldId: id }),
  'products.custom-field-archived': z.strictObject({ productId: id, fieldId: id }),
  'products.custom-field-restored': z.strictObject({ productId: id, fieldId: id }),
  'products.custom-fields-reordered': z.strictObject({ productId: id }),
  /** ADR-0118 §4: a topic fixes the rule of a field; `from` is the rule it fixed before (`null`: it inherited). */
  'products.topic-field-rule-set': z.strictObject({ productId: id, topicId: id, fieldId: id, from: rule.nullable(), to: rule }),
  /** «Volver a heredar»: the topic stops fixing the rule of the field. */
  'products.topic-field-rule-cleared': z.strictObject({ productId: id, topicId: id, fieldId: id }),
  /** Archiving a field drops its rules from every topic of the product: how many topics had one. */
  'products.topic-field-rules-dropped': z.strictObject({ productId: id, fieldId: id, count: z.number().int().min(1) }),
} as const;
