import { z } from 'zod';
import { acceptsSchema, customFieldFillSchema, customFieldOptionSchema, customFieldRuleSchema, customFieldSourceSchema, customFieldTrustSchema, customFieldTypeSchema, MAX_CUSTOM_FIELD_OPTIONS, maxFilesSchema } from './custom-fields.js';

const id = z.uuid();
const label = z.string().trim().normalize('NFC').min(1).max(60);
const help = z.string().trim().normalize('NFC').max(200).nullable();
const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/);
/** Text in a path or a body that names a product: any text up to a bound; what is not a product's id is reported per product, never repeated elsewhere. */
const productRef = z.string().min(1).max(100);

/** ADR-0120 §4: active fields per organization, a platform constant. `apps/api` ties it to the domain's. */
export const MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS = 30;
/** ADR-0120 §2: products one bulk adoption reaches. */
export const MAX_BULK_ADOPTION_PRODUCTS = 50;

/** ADR-0120 §1: a field of the organization's catalog, as its tenant admin and the PRODUCT_ADMINs who adopt it read it. Label, help and options are free text. */
export const organizationCustomFieldSchema = z
  .object({
    id,
    key: z.string(),
    label: z.string(),
    help: z.string().nullable(),
    type: customFieldTypeSchema,
    fill: customFieldFillSchema,
    source: customFieldSourceSchema,
    trust: customFieldTrustSchema.nullable(),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
    /** ADR-0143 §2: only for a `FILE` field (shared with every product that adopts it). */
    maxFiles: maxFilesSchema.optional(),
    accepts: acceptsSchema.optional(),
    archived: z.boolean(),
    /**
     * ADR-0120 §12: the products where the field is adopted and active, by name (empty for an archived field). Only in the tenant admin's read: a PRODUCT_ADMIN reads
     * the catalog to adopt from it and gets no `adoptedBy` (ADR-0017 least privilege).
     */
    adoptedBy: z.array(z.object({ productId: id, name: z.string() }).meta({ id: 'OrganizationCustomFieldAdopter' })).optional(),
  })
  .meta({ id: 'OrganizationCustomField' });
export type OrganizationCustomField = z.infer<typeof organizationCustomFieldSchema>;

/** `GET /v1/organization/custom-fields` (ADR-0120 §1, §6): every field, archived ones included, in the order they were added. Small: not paged. */
export const organizationCustomFieldCatalogSchema = z
  .object({ maxActiveFields: z.number().int(), fields: z.array(organizationCustomFieldSchema) })
  .meta({ id: 'OrganizationCustomFieldCatalog' });
export type OrganizationCustomFieldCatalog = z.infer<typeof organizationCustomFieldCatalogSchema>;

const shared = {
  label,
  /** A STATIC SELECT's or MULTI_SELECT's options in order (1..100, unique values); empty or absent for any other type. */
  options: z.array(customFieldOptionSchema).max(MAX_CUSTOM_FIELD_OPTIONS),
};

/**
 * `POST /v1/organization/custom-fields` (ADR-0120 §1): the tenant admin adds a field; `key`, `type`, `fill`, `source` and `trust` never change afterwards. The same rules
 * as a product field (ADR-0118 §2, §7, §8), without what a product decides (rule, visibility, condition). STRICT.
 */
export const addOrganizationCustomFieldRequestSchema = z
  .strictObject({
    key,
    type: customFieldTypeSchema,
    fill: customFieldFillSchema.optional(),
    source: customFieldSourceSchema.optional(),
    trust: customFieldTrustSchema.optional(),
    label: shared.label,
    help: help.optional(),
    options: shared.options.optional(),
    /** ADR-0143 §2: only for `FILE` (refused on any other type): 1..10, 1 when absent; and the categories it accepts. */
    maxFiles: maxFilesSchema.optional(),
    accepts: acceptsSchema.optional(),
  })
  .meta({ id: 'AddOrganizationCustomFieldRequest' });
export type AddOrganizationCustomFieldRequest = z.infer<typeof addOrganizationCustomFieldRequestSchema>;

/** `PUT /v1/organization/custom-fields/:fieldId` (ADR-0120 §2-§3): the label, help and options every adopting product reads. Every member is required. STRICT. */
export const changeOrganizationCustomFieldRequestSchema = z.strictObject({ label: shared.label, help, options: shared.options, maxFiles: maxFilesSchema.optional(), accepts: acceptsSchema.optional() }).meta({ id: 'ChangeOrganizationCustomFieldRequest' });
export type ChangeOrganizationCustomFieldRequest = z.infer<typeof changeOrganizationCustomFieldRequestSchema>;

/** `POST /v1/products/:productId/custom-fields/:fieldId/adopt` (ADR-0120 §2): the default rule of the field in the product, `OPTIONAL` when absent. STRICT. */
export const adoptCustomFieldRequestSchema = z.strictObject({ defaultRule: customFieldRuleSchema.optional() }).meta({ id: 'AdoptCustomFieldRequest' });
export type AdoptCustomFieldRequest = z.infer<typeof adoptCustomFieldRequestSchema>;

/** `POST /v1/organization/custom-fields/:fieldId/adoptions` (ADR-0120 §2): the products, 1..50 distinct, where the tenant admin adopts the field with `HIDDEN`. STRICT. */
export const adoptOrganizationCustomFieldInProductsRequestSchema = z
  .strictObject({ productIds: z.array(productRef).min(1).max(MAX_BULK_ADOPTION_PRODUCTS) })
  .meta({ id: 'AdoptOrganizationCustomFieldInProductsRequest' });
export type AdoptOrganizationCustomFieldInProductsRequest = z.infer<typeof adoptOrganizationCustomFieldInProductsRequestSchema>;

/**
 * `POST /v1/organization/custom-fields/promotions` (ADR-0120 §5): the field of a product that becomes the organization's, with the same id (201 answers it). The ids are
 * the caller's text, bounded: an unknown one is a 404. STRICT.
 */
export const promoteCustomFieldToOrganizationRequestSchema = z.strictObject({ productId: productRef, fieldId: productRef }).meta({ id: 'PromoteCustomFieldToOrganizationRequest' });
export type PromoteCustomFieldToOrganizationRequest = z.infer<typeof promoteCustomFieldToOrganizationRequestSchema>;

/**
 * What a bulk adoption did in each product, in the order given: `ADOPTED`, `ALREADY_ADOPTED`, or the code of the problem a single adoption would have answered
 * (`PRODUCT_NOT_FOUND`, `CUSTOM_FIELD_KEY_TAKEN`, `CUSTOM_FIELD_LIMIT_REACHED`, ...).
 */
export const bulkAdoptionResultSchema = z
  .object({ products: z.array(z.object({ productId: z.string(), outcome: z.string() })) })
  .meta({ id: 'BulkCustomFieldAdoptionResult' });
export type BulkAdoptionResult = z.infer<typeof bulkAdoptionResultSchema>;

/** ADR-0120 §5 «Unificar»: why a product's field cannot be unified with the organization field (same set as the API's `reason`). */
export const customFieldUnificationProblemSchema = z.enum(['KEY', 'TYPE', 'FILL', 'SOURCE', 'TRUST', 'OPTIONS', 'VALUES']);
export type CustomFieldUnificationProblem = z.infer<typeof customFieldUnificationProblemSchema>;

/** `POST /v1/organization/custom-fields/:fieldId/unifications`: the product and its own field of the same key to unify into the organization field of the path. */
export const requestCustomFieldUnificationRequestSchema = z.strictObject({ productId: productRef, localFieldId: productRef }).meta({ id: 'RequestCustomFieldUnificationRequest' });
export type RequestCustomFieldUnificationRequest = z.infer<typeof requestCustomFieldUnificationRequestSchema>;

const count = z.number().int().min(0);

/**
 * Why a unification could not merge (ADR-0120 §5), found when it switches the product: a requirement the pair no longer meets, or the organization field no longer
 * available. A fixed code, never a value.
 */
export const customFieldUnificationFailureSchema = z.enum(['KEY', 'TYPE', 'FILL', 'SOURCE', 'TRUST', 'OPTIONS', 'ORGANIZATION_FIELD_UNAVAILABLE']);
export type CustomFieldUnificationFailure = z.infer<typeof customFieldUnificationFailureSchema>;

/**
 * One unification and the progress of its background task: how many documents it rewrote, never which (ADR-0017, ADR-0120 §6). `FAILED`: it merged nothing, the
 * tickets it had rewritten went back to the product's field, and both fields are editable again (`failureReason` says why, `failedAt` when).
 */
export const customFieldUnificationSchema = z
  .object({
    id,
    productId: id,
    localFieldId: id,
    status: z.enum(['RUNNING', 'COMPLETED', 'FAILED']),
    /** How many tickets held a value of the field when it was asked. */
    ticketsAtStart: count,
    rewritten: z.object({ tickets: count, topicRules: count, conditions: count, automationRules: count }),
    startedAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    failureReason: customFieldUnificationFailureSchema.nullable(),
    failedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'CustomFieldUnification' });
export type CustomFieldUnification = z.infer<typeof customFieldUnificationSchema>;

/** A product whose own active field has the key of the organization field: whether it can be unified (else the first `reason`) and how many tickets hold a value. */
export const customFieldUnificationCandidateSchema = z
  .object({ productId: id, name: z.string(), localFieldId: id, tickets: count, eligible: z.boolean(), reason: customFieldUnificationProblemSchema.optional() })
  .meta({ id: 'CustomFieldUnificationCandidate' });
export type CustomFieldUnificationCandidate = z.infer<typeof customFieldUnificationCandidateSchema>;

/** `GET /v1/organization/custom-fields/:fieldId/unifications`: the products that could unify a field into it, and every unification into it, newest first. */
export const customFieldUnificationsSchema = z
  .object({ candidates: z.array(customFieldUnificationCandidateSchema), unifications: z.array(customFieldUnificationSchema) })
  .meta({ id: 'CustomFieldUnifications' });
export type CustomFieldUnifications = z.infer<typeof customFieldUnificationsSchema>;
