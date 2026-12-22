import { z } from 'zod';
import { resolvedWidgetAppearanceSchema, brandLevelSchema, widgetAppearanceLevelSchema, widgetContrastWarningsSchema } from './widget-appearance.js';

const id = z.uuid();
/** A group's name and an alias's label: the rules of a product's name (trimmed, one Unicode form, 1 to 100 characters), as the domain keeps them. */
const text = z.string().trim().normalize('NFC').min(1).max(100);
/** An id as the caller sends it: any text up to a bound. What is not an id of the organization is the domain's "not found" (or 422 for an alias), never a validation error. */
const idText = z.string().min(1).max(100);

/** `POST /v1/product-groups` (ADR-0116 §1): the TENANT_ADMIN creates a group with its name only. STRICT: members, identity, appearance and aliases come after. */
export const createProductGroupRequestSchema = z.strictObject({ name: text }).meta({ id: 'CreateProductGroupRequest' });
export type CreateProductGroupRequest = z.infer<typeof createProductGroupRequestSchema>;

/** `PUT /v1/product-groups/:groupId/name`: the panel's name of the group. Customers never see it. */
export const renameProductGroupRequestSchema = z.strictObject({ name: text }).meta({ id: 'RenameProductGroupRequest' });
export type RenameProductGroupRequest = z.infer<typeof renameProductGroupRequestSchema>;

/** What creating a group answers: its id. */
export const productGroupCreatedSchema = z.object({ id }).meta({ id: 'ProductGroupCreated' });
export type ProductGroupCreated = z.infer<typeof productGroupCreatedSchema>;

/** `POST /v1/product-groups/:groupId/members` (ADR-0116 §4): a product of the organization joins the group. Membership alone decides what the group offers. */
export const addProductGroupMemberRequestSchema = z.strictObject({ productId: idText }).meta({ id: 'AddProductGroupMemberRequest' });
export type AddProductGroupMemberRequest = z.infer<typeof addProductGroupMemberRequestSchema>;

/**
 * `POST /v1/product-groups/:groupId/aliases` (ADR-0116 §6): an alias points to a member product and to an active level-1 topic of it. Its label is the topic's name
 * when left out; unique in the group. It goes last in the order.
 */
export const addProductGroupAliasRequestSchema = z
  .strictObject({ productId: idText, topicId: idText, label: text.optional() })
  .meta({ id: 'AddProductGroupAliasRequest' });
export type AddProductGroupAliasRequest = z.infer<typeof addProductGroupAliasRequestSchema>;

/** What adding an alias answers: its id. */
export const productGroupAliasCreatedSchema = z.object({ id }).meta({ id: 'ProductGroupAliasCreated' });
export type ProductGroupAliasCreated = z.infer<typeof productGroupAliasCreatedSchema>;

/** `PUT /v1/product-groups/:groupId/aliases/:aliasId/label`: tickets keep the label they stored. */
export const renameProductGroupAliasRequestSchema = z.strictObject({ label: text }).meta({ id: 'RenameProductGroupAliasRequest' });
export type RenameProductGroupAliasRequest = z.infer<typeof renameProductGroupAliasRequestSchema>;

/** `PUT /v1/product-groups/:groupId/aliases/order`: the whole new order, every alias of the group exactly once (the domain checks it; a group holds at most fifty). */
export const reorderProductGroupAliasesRequestSchema = z.strictObject({ aliasIds: z.array(idText).max(50) }).meta({ id: 'ReorderProductGroupAliasesRequest' });
export type ReorderProductGroupAliasesRequest = z.infer<typeof reorderProductGroupAliasesRequestSchema>;

/** A row of «Productos › Grupos»: the name, the member products' ids, how many aliases and whether the customer identity is configured. */
export const productGroupSummarySchema = z
  .object({ id, name: z.string(), memberIds: z.array(id), aliasCount: z.int().nonnegative(), customerIdentityConfigured: z.boolean() })
  .meta({ id: 'ProductGroupSummary' });
export type ProductGroupSummary = z.infer<typeof productGroupSummarySchema>;

/** `GET /v1/product-groups`: every group of the organization, oldest first. No page: an organization holds a handful. */
export const productGroupListSchema = z.object({ items: z.array(productGroupSummarySchema) }).meta({ id: 'ProductGroupList' });
export type ProductGroupList = z.infer<typeof productGroupListSchema>;

/**
 * An alias as the TENANT_ADMIN reads it: the product and level-1 topic it points to, its label, and whether the widget offers it now (ADR-0116 §10: its product
 * active and its topic an active level-1 topic). One that is not available is kept and marked.
 */
export const productGroupAliasSchema = z
  .object({ id, productId: id, topicId: id, label: z.string(), available: z.boolean() })
  .meta({ id: 'ProductGroupAlias' });
export type ProductGroupAlias = z.infer<typeof productGroupAliasSchema>;

/**
 * One group for its TENANT_ADMIN (ADR-0116 §1): its members, how it verifies its customers (the shape of a product's, ADR-0023: the host of the key set, never its URL,
 * or the ids of the configured keys, never their material; `null` until configured) and its aliases in order. A response schema is an allowlist.
 */
export const productGroupSchema = z
  .object({
    id,
    name: z.string(),
    memberIds: z.array(id),
    customerIdentity: z
      .object({
        issuer: z.string(),
        keySource: z.enum(['JWKS', 'PUBLIC_KEYS']),
        jwksHost: z.string(),
        publicKeyIds: z.array(z.string()),
        algorithms: z.array(z.string()),
        allowedOrigins: z.array(z.string()),
      })
      .nullable(),
    aliases: z.array(productGroupAliasSchema),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ProductGroup' });
export type ProductGroup = z.infer<typeof productGroupSchema>;

/** ADR-0116 §5: a group's widget appearance for the panel, as a product's (ADR-0107 §22): its own options, the organization's, the appearance they resolve to, and its contrast warnings (ADR-0119). */
export const productGroupWidgetAppearanceSchema = z
  .object({ options: widgetAppearanceLevelSchema, organization: widgetAppearanceLevelSchema, organizationBrand: brandLevelSchema, resolved: resolvedWidgetAppearanceSchema, contrastWarnings: widgetContrastWarningsSchema })
  .meta({ id: 'ProductGroupWidgetAppearance' });
export type ProductGroupWidgetAppearance = z.infer<typeof productGroupWidgetAppearanceSchema>;

/**
 * `GET /v1/product-groups/{groupId}/topics` (ADR-0116 §6): the level-1 topics of each member product, in member order, for the alias editor of the TENANT_ADMIN.
 * Archived ones are flagged (an alias may still point to one); a product without topics has an empty list. A response schema is an allowlist.
 */
export const productGroupTopicsSchema = z
  .object({
    items: z.array(z.object({ productId: id, topics: z.array(z.object({ id, name: z.string(), archived: z.boolean() })) })),
  })
  .meta({ id: 'ProductGroupTopics' });
export type ProductGroupTopics = z.infer<typeof productGroupTopicsSchema>;
