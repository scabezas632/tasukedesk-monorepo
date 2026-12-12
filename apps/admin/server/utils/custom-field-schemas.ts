import { z } from 'zod';

/**
 * ADR-0118 §2-§5: the bodies the BFF accepts for the custom field catalog of a product and for the values of a ticket. Shape only, kept aligned with
 * `packages/contracts/src/custom-fields.ts` and `tickets.ts` (the admin cannot import contracts); every rule (a key taken, the limit of 20, a condition's chain) is the API's.
 */
const id = z.uuid();
/** ADR-0118 §2: ASCII letters, digits and underscore, a letter first, up to 40 characters. */
const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/);
const label = z.string().trim().normalize('NFC').min(1).max(60);
const help = z.string().trim().normalize('NFC').max(200).nullable();
const rule = z.enum(['HIDDEN', 'OPTIONAL', 'REQUIRED']);
const option = z.strictObject({ value: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/), label });
const options = z.array(option).max(100);
/** ADR-0143 §2: a `FILE` field's count (1..10, `MAX_CUSTOM_FIELD_FILES`) and the categories it accepts (`fileCategorySchema`); optional in the bodies, as in the contracts. */
const fileCategory = z.enum(['IMAGE', 'PDF', 'DOCUMENT', 'SPREADSHEET', 'PRESENTATION', 'VIDEO', 'OTHER']);
const maxFiles = z.number().int().min(1).max(10);
const accepts = z.array(fileCategory).max(fileCategory.options.length);
const condition = z.strictObject({ fieldId: id, values: z.array(z.string().min(1).max(60)).min(1).max(100), raiseTo: z.enum(['OPTIONAL', 'REQUIRED']) });

/** `POST /api/products/:productId/custom-fields`: `fill`, `source` and `trust` (§2, §7, §8) are shaped here; which combinations hold is the API's (422 naming the member). */
export const addCustomFieldBody = z.strictObject({
  key,
  type: z.enum(['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'FILE']),
  fill: z.enum(['MANUAL', 'SUGGESTED', 'CONTEXT']).optional(),
  source: z.enum(['STATIC', 'HOST']).optional(),
  trust: z.enum(['PAGE', 'TOKEN']).optional(),
  label,
  help: help.optional(),
  options: options.optional(),
  maxFiles: maxFiles.optional(),
  accepts: accepts.optional(),
  defaultRule: rule.optional(),
  visibleToCustomer: z.boolean().optional(),
  sharedWithIntegrations: z.boolean().optional(),
  condition: condition.nullable().optional(),
});

/** `PUT /api/products/:productId/custom-fields/:fieldId`: the whole editable part; `key`, `type`, `fill`, `source` and `trust` never change. */
export const changeCustomFieldBody = z.strictObject({
  label,
  help,
  options,
  maxFiles: maxFiles.optional(),
  accepts: accepts.optional(),
  defaultRule: rule,
  visibleToCustomer: z.boolean(),
  sharedWithIntegrations: z.boolean(),
  condition: condition.nullable(),
});

/** `PUT /api/products/:productId/custom-fields/order`: every active field once, in form order (at most the 20 active ones). */
export const reorderCustomFieldsBody = z.strictObject({ fieldIds: z.array(id).max(20) });

/** `PUT /api/products/:productId/topics/:topicId/field-rules/:fieldId`: the rule the topic fixes for the field. */
export const topicFieldRuleBody = z.strictObject({ rule });

export const customFieldParams = z.object({ productId: id, fieldId: id });
export const topicFieldRuleParams = z.object({ productId: id, topicId: id, fieldId: id });

const labelled = z.strictObject({ value: z.string().max(1000), label: z.string().max(1000) });

/**
 * `PUT /api/tickets/:id/custom-fields` (ADR-0118 §7, §10, Q8): values by key, `null` clears one, a list of site options takes `{ value, label }` (the agent types both),
 * a multiple selection a list of option values or, of site options, of `{ value, label }` (up to 200); at most the 20 active fields of the product. The limits per key
 * are the API's.
 */
export const ticketCustomFieldsBody = z.strictObject({
  values: z
    .record(key, z.union([z.string().max(1000), z.number(), z.boolean(), labelled, z.array(z.string().max(1000)).max(200), z.array(labelled).max(200)]).nullable())
    .refine((values) => Object.keys(values).length <= 20, { message: 'too_many_custom_fields' }),
});

/**
 * ADR-0120 §1: `POST /api/organization/custom-fields`, the tenant admin's new field of the organization: its kind (fixed for life) and the part every adopting product
 * shares (`label`, `help`, the fixed `options`). What each product decides (rule, condition, who sees it) is not the organization's, so it is refused here.
 */
export const addOrganizationCustomFieldBody = z.strictObject({
  key,
  type: z.enum(['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'FILE']),
  fill: z.enum(['MANUAL', 'SUGGESTED', 'CONTEXT']).optional(),
  source: z.enum(['STATIC', 'HOST']).optional(),
  trust: z.enum(['PAGE', 'TOKEN']).optional(),
  label,
  help: help.optional(),
  options: options.optional(),
  maxFiles: maxFiles.optional(),
  accepts: accepts.optional(),
});

/** ADR-0120 §3: `PUT /api/organization/custom-fields/:fieldId`, the whole shared part; never the kind, never a product's part. */
export const changeOrganizationCustomFieldBody = z.strictObject({ label, help, options, maxFiles: maxFiles.optional(), accepts: accepts.optional() });

/** ADR-0120 §2: `POST /api/organization/custom-fields/:fieldId/adoptions`, the products the tenant admin adopts the field in (1 to 50, the API's bounds). */
export const adoptOrganizationCustomFieldBody = z.strictObject({ productIds: z.array(z.string().min(1).max(100)).min(1).max(50) });

/** ADR-0120 §5: `POST /api/organization/custom-fields/promotions`, the field of a product the tenant admin makes the organization's (with the same id). */
export const promoteCustomFieldBody = z.strictObject({ productId: id, fieldId: id });

/** ADR-0120 §5 «Unificar»: `POST /api/organization/custom-fields/:fieldId/unifications`, the product and its own field of the same key to unify into the field. */
export const unifyCustomFieldBody = z.strictObject({ productId: id, localFieldId: id });

/** ADR-0120 §2: `POST /api/products/:productId/custom-fields/:fieldId/adopt`, the rule the field takes in the product (the API's default when absent). */
export const adoptCustomFieldBody = z.strictObject({ defaultRule: rule.optional() });

export const organizationCustomFieldParams = z.object({ fieldId: id });
