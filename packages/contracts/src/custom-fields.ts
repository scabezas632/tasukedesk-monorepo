import { z } from 'zod';

const id = z.uuid();

/** ADR-0118 §2: the types of a custom field. Kept equal to the API's `CUSTOM_FIELD_TYPES` by a test there. A `MULTI_SELECT` holds several options (Q8); a `FILE` holds attachments (ADR-0143). */
export const customFieldTypeSchema = z.enum(['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'FILE']);
export type CustomFieldType = z.infer<typeof customFieldTypeSchema>;
/** ADR-0118 §2: who knows the value: the customer (`MANUAL`), the customer confirming the product's value (`SUGGESTED`) or the product alone (`CONTEXT`). */
export const customFieldFillSchema = z.enum(['MANUAL', 'SUGGESTED', 'CONTEXT']);
export type CustomFieldFill = z.infer<typeof customFieldFillSchema>;
/** ADR-0118 §7: where a SELECT's options come from: the catalog (`STATIC`) or the customer's token (`HOST`). Every other field is `STATIC`. */
export const customFieldSourceSchema = z.enum(['STATIC', 'HOST']);
export type CustomFieldSource = z.infer<typeof customFieldSourceSchema>;
/** ADR-0118 §8: how a `CONTEXT` value arrives: unsigned from the page (`PAGE`) or signed in the customer's token (`TOKEN`). */
export const customFieldTrustSchema = z.enum(['PAGE', 'TOKEN']);
export type CustomFieldTrust = z.infer<typeof customFieldTrustSchema>;
/** ADR-0118 §4: ordered `HIDDEN` < `OPTIONAL` < `REQUIRED`. */
export const customFieldRuleSchema = z.enum(['HIDDEN', 'OPTIONAL', 'REQUIRED']);
export type CustomFieldRule = z.infer<typeof customFieldRuleSchema>;

/**
 * ADR-0143 §2: the categories a `FILE` field accepts, grouping the attachment types of ADR-0049 §3 (`OTHER` is the rest of the installation's list). Kept equal to the
 * API's `FILE_CATEGORIES` by a test there.
 */
export const fileCategorySchema = z.enum(['IMAGE', 'PDF', 'DOCUMENT', 'SPREADSHEET', 'PRESENTATION', 'VIDEO', 'OTHER']).meta({ id: 'FileCategory' });
export type FileCategory = z.infer<typeof fileCategorySchema>;
/** ADR-0143 §2: a `FILE` field admits 1..10 files (1 when not given); no category in `accepts` means any type the installation allows. */
export const MAX_CUSTOM_FIELD_FILES = 10;
export const maxFilesSchema = z.number().int().min(1).max(MAX_CUSTOM_FIELD_FILES);
export const acceptsSchema = z.array(fileCategorySchema).max(fileCategorySchema.options.length);

/** ADR-0118 §2 limits. `apps/api/test/custom-fields-contract-limits.spec.ts` ties them to the domain's. */
export const MAX_ACTIVE_CUSTOM_FIELDS = 20;
export const MAX_CUSTOM_FIELD_OPTIONS = 100;
const label = z.string().trim().normalize('NFC').min(1).max(60);
const help = z.string().trim().normalize('NFC').max(200).nullable();
const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/);
const optionValue = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);

export const customFieldOptionSchema = z.object({ value: optionValue, label }).meta({ id: 'CustomFieldOption' });
export type CustomFieldOption = z.infer<typeof customFieldOptionSchema>;

/** ADR-0118 §5: "if the controller (a STATIC SELECT's or MULTI_SELECT's option values, or "true"/"false" for a CHECKBOX) holds one of `values` (a MULTI_SELECT: contains one, Q8), this field rises to `raiseTo`". */
export const customFieldConditionSchema = z
  .object({ fieldId: id, values: z.array(z.string().min(1).max(60)).min(1).max(MAX_CUSTOM_FIELD_OPTIONS), raiseTo: z.enum(['OPTIONAL', 'REQUIRED']) })
  .meta({ id: 'CustomFieldCondition' });
export type CustomFieldCondition = z.infer<typeof customFieldConditionSchema>;

/** ADR-0120 §2: whose definition a field of a product is: its own (`PRODUCT`) or adopted from the organization (`ORGANIZATION`, its label, help and options read-only here). */
export const customFieldScopeSchema = z.enum(['PRODUCT', 'ORGANIZATION']);
export type CustomFieldScope = z.infer<typeof customFieldScopeSchema>;

/**
 * One field of a product as a member of the product reads it: everything but bookkeeping. Labels, help and options are free text of an admin. An adopted field
 * (`scope: ORGANIZATION`) shows the organization's label, help and options; a PUT of it must send them unchanged (409 `CUSTOM_FIELD_SHARED_WITH_ORGANIZATION`).
 */
export const customFieldSchema = z
  .object({
    id,
    /** ADR-0120 §2; `PRODUCT` when absent (a response of an API before ADR-0120). */
    scope: customFieldScopeSchema.default('PRODUCT'),
    key: z.string(),
    label: z.string(),
    help: z.string().nullable(),
    type: customFieldTypeSchema,
    fill: customFieldFillSchema,
    source: customFieldSourceSchema,
    /** Exactly for a `CONTEXT` field; `null` for every other. */
    trust: customFieldTrustSchema.nullable(),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
    defaultRule: customFieldRuleSchema,
    visibleToCustomer: z.boolean(),
    sharedWithIntegrations: z.boolean(),
    archived: z.boolean(),
    condition: z.object({ fieldId: id, values: z.array(z.string()), raiseTo: z.enum(['OPTIONAL', 'REQUIRED']) }).nullable(),
    /** ADR-0143 §2: only for a `FILE` field: how many files it admits (1..10). Absent for every other type. */
    maxFiles: maxFilesSchema.optional(),
    /** ADR-0143 §2: only for a `FILE` field: the categories it accepts; empty accepts any type the installation allows. Absent for every other type. */
    accepts: acceptsSchema.optional(),
    /** ADR-0120 §5 «Unificar»: the organization field this field of the product is being unified into; the field is read only meanwhile. Absent otherwise. */
    unifyingInto: id.optional(),
    /** ADR-0120 §5: the organization field this archived field of the product was unified into; its `label` is that field's. Absent otherwise. */
    mergedInto: id.optional(),
  })
  .meta({ id: 'CustomField' });
export type CustomField = z.infer<typeof customFieldSchema>;

/** The rule one topic fixes for one field (ADR-0118 §4); a field a topic does not name inherits. */
export const topicFieldRuleSchema = z.object({ topicId: id, fieldId: id, rule: customFieldRuleSchema }).meta({ id: 'TopicFieldRule' });
export type TopicFieldRule = z.infer<typeof topicFieldRuleSchema>;

/**
 * `GET /v1/products/:productId/custom-fields` (ADR-0118 §2, §9): the fields of a product in form order, archived ones included, and every rule its topics fix (archived topics
 * included: archiving a topic keeps its rules). A catalog is small and one per product: not paged. A product without fields answers an empty catalog.
 */
export const customFieldCatalogSchema = z
  .object({ productId: id, maxActiveFields: z.number().int(), fields: z.array(customFieldSchema), topicRules: z.array(topicFieldRuleSchema) })
  .meta({ id: 'CustomFieldCatalog' });
export type CustomFieldCatalog = z.infer<typeof customFieldCatalogSchema>;

const editable = {
  label,
  help: help.optional(),
  /** A SELECT's options in order (1..100, unique values); empty or absent for any other type. */
  options: z.array(customFieldOptionSchema).max(MAX_CUSTOM_FIELD_OPTIONS).optional(),
  defaultRule: customFieldRuleSchema.optional(),
  visibleToCustomer: z.boolean().optional(),
  sharedWithIntegrations: z.boolean().optional(),
  condition: customFieldConditionSchema.nullable().optional(),
  /** ADR-0143 §2: only for `FILE` (refused on any other type): 1..10, 1 when absent. */
  maxFiles: maxFilesSchema.optional(),
  /** ADR-0143 §2: only for `FILE` (refused on any other type): the categories it accepts; empty or absent, any type the installation allows. */
  accepts: acceptsSchema.optional(),
};

/**
 * `POST /v1/products/:productId/custom-fields` (ADR-0118 §2): a PRODUCT_ADMIN adds a field. `key`, `type`, `fill`, `source` and `trust` never change afterwards. STRICT.
 * `fill` defaults to `MANUAL` and `source` to `STATIC`; `HOST` is for a SELECT or MULTI_SELECT that is not `CONTEXT` and has no static options (§7). A `CONTEXT` field (§8) is a TEXT, a
 * NUMBER or a static SELECT, requires `trust`, is never visible to the customer and takes no condition and no topic rule; any other field takes no `trust`. The domain
 * refuses a combination that breaks these (a `MULTI_SELECT` is STATIC or HOST, MANUAL or SUGGESTED, never CONTEXT) with 422 `INVALID_CUSTOM_FIELD_DATA` naming the member (`fill`, `source`, `trust`,
 * `type`, `options`, `visibleToCustomer`, `defaultRule`, `condition`). Omitted flags take the ADR's defaults: rule `OPTIONAL`, visible to the customer (not for
 * `CONTEXT`), not shared with integrations.
 */
export const addCustomFieldRequestSchema = z
  .strictObject({ key, type: customFieldTypeSchema, fill: customFieldFillSchema.optional(), source: customFieldSourceSchema.optional(), trust: customFieldTrustSchema.optional(), ...editable }).meta({ id: 'AddCustomFieldRequest' });
export type AddCustomFieldRequest = z.infer<typeof addCustomFieldRequestSchema>;

export const customFieldCreatedSchema = z.object({ id }).meta({ id: 'CustomFieldCreated' });
export type CustomFieldCreated = z.infer<typeof customFieldCreatedSchema>;

/**
 * `PUT /v1/products/:productId/custom-fields/:fieldId` (ADR-0118 §2): replaces the editable part of an active field. Every member is required (a PUT is the whole state),
 * and `key`, `type`, `fill`, `source` and `trust` are not members: they never change. STRICT.
 */
export const changeCustomFieldRequestSchema = z
  .strictObject({
    label,
    help,
    options: z.array(customFieldOptionSchema).max(MAX_CUSTOM_FIELD_OPTIONS),
    defaultRule: customFieldRuleSchema,
    visibleToCustomer: z.boolean(),
    sharedWithIntegrations: z.boolean(),
    condition: customFieldConditionSchema.nullable(),
    /** ADR-0143 §2: for a `FILE` field, the whole state like the rest (absent means 1 and none); refused on any other type. */
    maxFiles: maxFilesSchema.optional(),
    accepts: acceptsSchema.optional(),
  })
  .meta({ id: 'ChangeCustomFieldRequest' });
export type ChangeCustomFieldRequest = z.infer<typeof changeCustomFieldRequestSchema>;

/** `PUT /v1/products/:productId/custom-fields/order`: every ACTIVE field exactly once, in form order. Archived ones keep their place after them. STRICT. */
export const reorderCustomFieldsRequestSchema = z.strictObject({ fieldIds: z.array(id).max(MAX_ACTIVE_CUSTOM_FIELDS) }).meta({ id: 'ReorderCustomFieldsRequest' });
export type ReorderCustomFieldsRequest = z.infer<typeof reorderCustomFieldsRequestSchema>;

/** `PUT /v1/products/:productId/topics/:topicId/field-rules/:fieldId` (ADR-0118 §4): the topic fixes the rule of the field. STRICT. */
export const setTopicFieldRuleRequestSchema = z.strictObject({ rule: customFieldRuleSchema }).meta({ id: 'SetTopicFieldRuleRequest' });
export type SetTopicFieldRuleRequest = z.infer<typeof setTopicFieldRuleRequestSchema>;

/**
 * One field as the customer's form reads it (ADR-0118 §7, §10): what the widget shows and evaluates, never whether it is shared with integrations. A `SUGGESTED` field
 * is shown like a `MANUAL` one (the page may preload it); a `HOST` SELECT carries the options the customer's token signed for its key (never a CONTEXT field).
 */
export const customerFormFieldSchema = z
  .object({
    id,
    key: z.string(),
    label: z.string(),
    help: z.string().nullable(),
    type: customFieldTypeSchema,
    fill: z.enum(['MANUAL', 'SUGGESTED']),
    source: customFieldSourceSchema,
    options: z.array(z.object({ value: z.string(), label: z.string() })),
    defaultRule: customFieldRuleSchema,
    visibleToCustomer: z.boolean(),
    condition: z.object({ fieldId: id, values: z.array(z.string()), raiseTo: z.enum(['OPTIONAL', 'REQUIRED']) }).nullable(),
    /** ADR-0143 §2: only for a `FILE` field: how many files it admits and the categories it accepts (empty: any type the installation allows). */
    maxFiles: maxFilesSchema.optional(),
    accepts: acceptsSchema.optional(),
  })
  .meta({ id: 'CustomerFormField' });
export type CustomerFormField = z.infer<typeof customerFormFieldSchema>;

/** The rules one active topic fixes, by field. */
export const customerFormTopicSchema = z
  .object({ topicId: id, parentTopicId: id.nullable(), fieldRules: z.array(z.object({ fieldId: id, rule: customFieldRuleSchema })) })
  .meta({ id: 'CustomerFormTopic' });
export type CustomerFormTopic = z.infer<typeof customerFormTopicSchema>;

/**
 * The query of `GET /v1/me/form`: a group's widget (ADR-0116 §9) names the alias the customer chose, whose product's form it reads; a product's widget names none. Any
 * text up to a bound: what is not an alias the group offers now is a 422 `ALIAS_NOT_AVAILABLE`, as when opening a ticket. STRICT.
 */
export const customerFormQuerySchema = z.strictObject({ aliasId: z.string().min(1).max(100).optional() });
export type CustomerFormQuery = z.infer<typeof customerFormQuerySchema>;

/**
 * `GET /v1/me/form` (ADR-0118 §4-§5, §7, §10): what the widget needs to evaluate the form of a new ticket locally: the ACTIVE MANUAL and SUGGESTED fields of the product
 * of the customer's token (for a group, of the alias's product, with only the topics under the alias) in form order, a `HOST` SELECT with the options the token of this
 * request signed for its key (flat keys, also for a group) and left out when it signed none; never a `CONTEXT` field; and every ACTIVE topic with where it hangs and the rules it fixes (rules for archived fields never appear). The widget resolves the rule of each
 * field as the API does: nearest topic rule, else `defaultRule`; a condition only raises and needs a visible controller. `suggestsArticles` (ADR-0170 §4): whether to ask
 * `POST /v1/me/article-suggestions` for articles before the ticket; while it is `false` nothing else is asked for.
 */
export const customerFormSchema = z.object({ fields: z.array(customerFormFieldSchema), topics: z.array(customerFormTopicSchema), suggestsArticles: z.boolean() }).meta({ id: 'CustomerForm' });
export type CustomerForm = z.infer<typeof customerFormSchema>;
