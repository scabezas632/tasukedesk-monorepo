import { z } from 'zod';

const id = z.uuid();
const rule = z.enum(['HIDDEN', 'OPTIONAL', 'REQUIRED']);
/** ADR-0118 §2: a key is letters, digits and underscore, starting with a letter, up to 40: a bounded identifier, never free text. */
const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/);
/** ADR-0120 §6: an organization field's events carry its id and key only, never its label, help or options. */
const organizationField = z.strictObject({ fieldId: id, key });
/** A count of documents a unification rewrote: a number, never a list of them (ADR-0120 §6: how many, not which). */
const count = z.number().int().min(0);

/**
 * Payload contract of the custom field events of the products context (outbox, ADR-0021, ADR-0118 §2). Strict on purpose: a label, a help text or an option is free text
 * chosen by a product admin, so a key that is not listed here makes the outbox mapper refuse the event (golden rule 7). Ids and fixed codes only.
 */
export const productsCustomFieldEventSchemas = {
  'products.custom-field-added': z.strictObject({
    productId: id,
    fieldId: id,
    fieldType: z.enum(['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'FILE']),
    fill: z.enum(['MANUAL', 'SUGGESTED', 'CONTEXT']),
    source: z.enum(['STATIC', 'HOST']),
    /** Exactly for a `CONTEXT` field (§8); `null` for every other. */
    trust: z.enum(['PAGE', 'TOKEN']).nullable(),
  }),
  'products.custom-field-changed': z.strictObject({ productId: id, fieldId: id }),
  'products.custom-field-archived': z.strictObject({ productId: id, fieldId: id }),
  'products.custom-field-restored': z.strictObject({ productId: id, fieldId: id }),
  'products.custom-fields-reordered': z.strictObject({ productId: id }),
  /** ADR-0120 §2: a product adopted an organization field, with the same field id; adopting it again after stopping is `products.custom-field-restored`. */
  'products.custom-field-adopted': z.strictObject({ productId: id, fieldId: id, key }),
  'products.organization-custom-field-added': organizationField,
  'products.organization-custom-field-changed': organizationField,
  'products.organization-custom-field-archived': organizationField,
  'products.organization-custom-field-restored': organizationField,
  /** ADR-0120 §5: a product's own field became the organization's, with the same field id; `productId` is the product it came from. */
  'products.organization-custom-field-promoted': z.strictObject({ fieldId: id, key, productId: id }),
  /**
   * ADR-0120 §5 «Unificar»: the organization admin asked to unify the product's own field `localFieldId` into the organization field `fieldId` (its key);
   * `tickets` is how many tickets held a value of it then.
   */
  'products.organization-custom-field-unification-started': z.strictObject({ unificationId: id, productId: id, localFieldId: id, fieldId: id, key, tickets: count }),
  /** The background task finished: how many tickets, topics, conditions of the catalog and automation rules it rewrote to the organization field. */
  'products.organization-custom-field-unification-completed': z.strictObject({
    unificationId: id,
    productId: id,
    localFieldId: id,
    fieldId: id,
    key,
    tickets: count,
    topicRules: count,
    conditions: count,
    automationRules: count,
  }),
  /**
   * The background task could not merge (a requirement the pair no longer meets, or the organization field no longer available): nothing merged, the tickets it had
   * rewritten went back to the product's field and both fields are editable again. `reason` is a fixed code, never a value; the counts are what it rewrote before.
   */
  'products.organization-custom-field-unification-failed': z.strictObject({
    unificationId: id,
    productId: id,
    localFieldId: id,
    fieldId: id,
    key,
    reason: z.enum(['KEY', 'TYPE', 'FILL', 'SOURCE', 'TRUST', 'OPTIONS', 'ORGANIZATION_FIELD_UNAVAILABLE']),
    tickets: count,
    topicRules: count,
    conditions: count,
    automationRules: count,
  }),
  /** ADR-0118 §4: a topic fixes the rule of a field; `from` is the rule it fixed before (`null`: it inherited). */
  'products.topic-field-rule-set': z.strictObject({ productId: id, topicId: id, fieldId: id, from: rule.nullable(), to: rule }),
  /** «Volver a heredar»: the topic stops fixing the rule of the field. */
  'products.topic-field-rule-cleared': z.strictObject({ productId: id, topicId: id, fieldId: id }),
  /** Archiving a field drops its rules from every topic of the product: how many topics had one. */
  'products.topic-field-rules-dropped': z.strictObject({ productId: id, fieldId: id, count: z.number().int().min(1) }),
} as const;
