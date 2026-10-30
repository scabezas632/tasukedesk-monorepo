import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();

/** ADR-0091 §1: the fixed palette of a tag, so it reads in both panel themes. `apps/api/test/tags-contract-limits.spec.ts` ties it to the domain's `TAG_COLORS`. */
export const TAG_COLOR_VALUES = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const;
export const tagColorSchema = z.enum(TAG_COLOR_VALUES).meta({ id: 'TagColor' });
export type TagColor = z.infer<typeof tagColorSchema>;

/** A tag name as the domain keeps it: trimmed, in one Unicode form. `apps/api/test/tags-contract-limits.spec.ts` ties the limit to the domain's. */
const tagName = z.string().trim().normalize('NFC').min(1).max(50);

/**
 * What an agent with a role in the product reads of a tag (ADR-0091 §1): its name, its color (`null`: none) and whether it was archived (a tag in use is
 * archived, never deleted). Internal: no customer contract exposes tags (ADR-0091 §6). A response schema is an allowlist.
 */
export const tagSchema = z.object({ id, productId: id, name: z.string(), color: tagColorSchema.nullable(), archived: z.boolean() }).meta({ id: 'Tag' });
export type Tag = z.infer<typeof tagSchema>;

/** `GET /v1/products/:productId/tags`: the whole catalog of the product, archived tags included, in the order they were added. Not paged: a catalog is bounded. */
export const tagListSchema = z.object({ items: z.array(tagSchema) }).meta({ id: 'TagList' });
export type TagList = z.infer<typeof tagListSchema>;

/** `POST /v1/products/:productId/tags` (ADR-0091 §1): a PRODUCT_ADMIN adds a tag to the catalog of the product. STRICT: the product is the path's. */
export const addTagRequestSchema = z.strictObject({ name: tagName, color: tagColorSchema.nullable().optional() }).meta({ id: 'AddTagRequest' });
export type AddTagRequest = z.infer<typeof addTagRequestSchema>;

/** What adding a tag answers: its id. */
export const tagCreatedSchema = z.object({ id }).meta({ id: 'TagCreated' });
export type TagCreated = z.infer<typeof tagCreatedSchema>;

/** `PUT /v1/tags/:tagId/name`: tickets and companies keep pointing at the same tag id, so the new name shows everywhere. STRICT. */
export const renameTagRequestSchema = z.strictObject({ name: tagName }).meta({ id: 'RenameTagRequest' });
export type RenameTagRequest = z.infer<typeof renameTagRequestSchema>;

/** `PUT /v1/tags/:tagId/color`: a color of the palette, or `null` for none. STRICT. */
export const recolorTagRequestSchema = z.strictObject({ color: tagColorSchema.nullable() }).meta({ id: 'RecolorTagRequest' });
export type RecolorTagRequest = z.infer<typeof recolorTagRequestSchema>;

/** The tags of a company in a product: at most 50, the same cap as a ticket's (ADR-0091 §3). */
const companyTagIds = z.array(id).max(50);

/**
 * `PUT /v1/products/:productId/company-tags/:companyId` (ADR-0091 §3): the PRODUCT_ADMIN of the product sets the WHOLE set of tags the company has in the product, by
 * id; an empty list clears it. A tag the company does not have yet must be an active tag of the product's catalog. STRICT: the product and the company are the path's.
 */
export const setCompanyTagsRequestSchema = z.strictObject({ tagIds: companyTagIds }).meta({ id: 'SetCompanyTagsRequest' });
export type SetCompanyTagsRequest = z.infer<typeof setCompanyTagsRequestSchema>;

/** What setting the tags of a company answers: the set it has in the product after the change, by id (the panel names them from the catalog). */
export const companyTagsSchema = z.object({ tagIds: companyTagIds }).meta({ id: 'CompanyTags' });
export type CompanyTags = z.infer<typeof companyTagsSchema>;

export const listCompanyTagAssignmentsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // expanded into query parameters
export type ListCompanyTagAssignmentsQuery = z.infer<typeof listCompanyTagAssignmentsQuerySchema>;

/** `GET /v1/products/:productId/company-tags`: a page of the companies with at least one tag in the product, newest company first. Company names are not personal data (ADR-0060 §7). */
export const companyTagAssignmentListSchema = z
  .object({ items: z.array(z.object({ companyId: z.string(), companyName: z.string(), tagIds: companyTagIds })), nextCursor: z.string().nullable() })
  .meta({ id: 'CompanyTagAssignmentList' });
export type CompanyTagAssignmentList = z.infer<typeof companyTagAssignmentListSchema>;

/** `GET /v1/companies/:companyId/tags` (ADR-0091 §3, §8): the tags the company has in each product the caller holds a role in, empty where it has none. Internal (§6). */
export const companyTagsByProductSchema = z
  .object({ items: z.array(z.object({ productId: z.string(), productName: z.string(), tagIds: companyTagIds })) })
  .meta({ id: 'CompanyTagsByProduct' });
export type CompanyTagsByProduct = z.infer<typeof companyTagsByProductSchema>;
