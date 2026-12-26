import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
/** Trimmed and in one Unicode form, as the domain keeps it (`apps/api/src/bulletins/domain/service-catalog.ts` has the same limits). */
const name = z.string().trim().normalize('NFC').min(1).max(100);
const componentDescription = z.string().trim().normalize('NFC').max(300);

/** ADR-0173 §3: a widget is that of a product or of a product group (ADR-0116). */
export const componentWidgetRefSchema = z.strictObject({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id }).meta({ id: 'ComponentWidgetRef' });
export type ComponentWidgetRef = z.infer<typeof componentWidgetRefSchema>;

/** Where a group, or a component without a group, is seen: every widget (those added later too), or these. */
export const componentVisibilitySchema = z
  .discriminatedUnion('kind', [z.strictObject({ kind: z.literal('ALL') }), z.strictObject({ kind: z.literal('SOME'), widgets: z.array(componentWidgetRefSchema).max(500) })])
  .meta({ id: 'ComponentVisibility' });
export type ComponentVisibility = z.infer<typeof componentVisibilitySchema>;

/** ADR-0173 §2: «Con problemas» or «Caído», said of each component an incident affects. */
export const componentImpactSchema = z.enum(['DEGRADED', 'DOWN']);
export type ComponentImpact = z.infer<typeof componentImpactSchema>;
/** ADR-0173 §3: from the open incidents. `OPERATIONAL`: no problem was reported, which is not a measure of anything. */
export const componentStateSchema = z.enum(['OPERATIONAL', ...componentImpactSchema.options]);
export type ComponentState = z.infer<typeof componentStateSchema>;

const componentFields = { id, name: z.string(), description: z.string().optional(), state: componentStateSchema };

/** `GET /v1/service-components`: the groups in order with their components, the components without a group, and the widgets of the organization. A response schema is an allowlist. */
export const serviceCatalogSchema = z
  .object({
    groups: z.array(z.object({ id, name: z.string(), visibility: componentVisibilitySchema, state: componentStateSchema, components: z.array(z.object(componentFields)) })),
    components: z.array(z.object({ ...componentFields, visibility: componentVisibilitySchema })),
    widgets: z.array(z.object({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id, name: z.string(), products: z.array(z.string()) })),
  })
  .meta({ id: 'ServiceCatalog' });
export type ServiceCatalog = z.infer<typeof serviceCatalogSchema>;

export const componentGroupCreatedSchema = z.object({ id }).meta({ id: 'ComponentGroupCreated' });
export type ComponentGroupCreated = z.infer<typeof componentGroupCreatedSchema>;
export const serviceComponentCreatedSchema = z.object({ id }).meta({ id: 'ServiceComponentCreated' });
export type ServiceComponentCreated = z.infer<typeof serviceComponentCreatedSchema>;

export const createComponentGroupRequestSchema = z.strictObject({ name, visibility: componentVisibilitySchema.optional() }).meta({ id: 'CreateComponentGroupRequest' });
export type CreateComponentGroupRequest = z.infer<typeof createComponentGroupRequestSchema>;
export const updateComponentGroupRequestSchema = z.strictObject({ name, visibility: componentVisibilitySchema }).meta({ id: 'UpdateComponentGroupRequest' });
export type UpdateComponentGroupRequest = z.infer<typeof updateComponentGroupRequestSchema>;
export const componentGroupOrderRequestSchema = z.strictObject({ groupIds: z.array(id).max(20) }).meta({ id: 'ComponentGroupOrderRequest' });
export type ComponentGroupOrderRequest = z.infer<typeof componentGroupOrderRequestSchema>;

/** `visibility` only for a component without a group (ADR-0173 §3): the use case refuses it inside one. */
export const createServiceComponentRequestSchema = z
  .strictObject({ name, description: componentDescription.optional(), groupId: id.nullable().optional(), visibility: componentVisibilitySchema.optional() })
  .meta({ id: 'CreateServiceComponentRequest' });
export type CreateServiceComponentRequest = z.infer<typeof createServiceComponentRequestSchema>;
/** Replaces the component: a description left out is removed. */
export const updateServiceComponentRequestSchema = z
  .strictObject({ name, description: componentDescription.optional(), groupId: id.nullable(), visibility: componentVisibilitySchema.optional() })
  .meta({ id: 'UpdateServiceComponentRequest' });
export type UpdateServiceComponentRequest = z.infer<typeof updateServiceComponentRequestSchema>;
export const serviceComponentOrderRequestSchema = z.strictObject({ groupId: id.nullable(), componentIds: z.array(id).max(30) }).meta({ id: 'ServiceComponentOrderRequest' });
export type ServiceComponentOrderRequest = z.infer<typeof serviceComponentOrderRequestSchema>;

/** ADR-0173 §2: the stages of an incident, in their usual order; it may go back. `RESOLVED` closes it. */
export const incidentStageSchema = z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED']);
export type IncidentStage = z.infer<typeof incidentStageSchema>;

/** Somebody of the team, for the panel only; `displayName` is `null` when the organization no longer has them. Never an e-mail. */
export const bulletinPersonSchema = z.object({ agentId: id, displayName: z.string().nullable() }).meta({ id: 'BulletinPerson' });

export const bulletinUpdateSchema = z
  .object({ id, stage: incidentStageSchema, text: z.string(), at: instant, author: bulletinPersonSchema, editedAt: instant.nullable() })
  .meta({ id: 'BulletinUpdate' });
export type BulletinUpdate = z.infer<typeof bulletinUpdateSchema>;

/** `archived`: the component was deleted from the catalog and cannot be named any more; a draft that names it is not published until it leaves. */
export const bulletinComponentSchema = z
  .object({ id, name: z.string(), groupName: z.string().nullable(), impact: componentImpactSchema, archived: z.boolean() })
  .meta({ id: 'BulletinComponent' });

/**
 * ADR-0173 §2: of the customers whose widget shows a bulletin, those of every company or only those of some. A contact without a company sees only what is for every one. `SOME`
 * with none is a choice to finish: it is for nobody, and is not published.
 */
export const bulletinAudienceSchema = z
  .discriminatedUnion('kind', [z.strictObject({ kind: z.literal('ALL') }), z.strictObject({ kind: z.literal('SOME'), companyIds: z.array(id).max(500) })])
  .meta({ id: 'BulletinAudience' });
export type BulletinAudience = z.infer<typeof bulletinAudienceSchema>;

/** A company by its name, for whoever writes a bulletin: never its domains nor its people. */
export const bulletinCompanySchema = z.object({ id, name: z.string() }).meta({ id: 'BulletinCompany' });
export type BulletinCompany = z.infer<typeof bulletinCompanySchema>;
/** `GET /v1/bulletins/companies`: the companies of the organization, newest first, a page at a time. */
export const bulletinCompanyPageSchema = z.object({ items: z.array(bulletinCompanySchema), nextCursor: z.string().nullable() }).meta({ id: 'BulletinCompanyPage' });
export type BulletinCompanyPage = z.infer<typeof bulletinCompanyPageSchema>;

const bulletinFields = {
  id,
  /** What the next change names. */
  version: z.int(),
  kind: z.enum(['INCIDENT']),
  title: z.string(),
  stage: incidentStageSchema,
  components: z.array(bulletinComponentSchema),
  startedAt: instant.nullable(),
  createdAt: instant,
  createdBy: bulletinPersonSchema,
  /** `null`: a draft, which no customer sees. */
  publishedAt: instant.nullable(),
  closedAt: instant.nullable(),
};

/** `companyCount`: how many companies it is for, `null` when it is for every one. */
export const bulletinSummarySchema = z.object({ ...bulletinFields, companyCount: z.int().nullable(), lastUpdate: bulletinUpdateSchema.nullable() }).meta({ id: 'BulletinSummary' });
export type BulletinSummary = z.infer<typeof bulletinSummarySchema>;

/** `GET /v1/bulletins`: the open ones and the drafts, newest first, and how many are closed. */
export const bulletinBoardSchema = z.object({ open: z.array(bulletinSummarySchema), drafts: z.array(bulletinSummarySchema), closedCount: z.int() }).meta({ id: 'BulletinBoard' });
export type BulletinBoard = z.infer<typeof bulletinBoardSchema>;

export const bulletinPageSchema = z.object({ items: z.array(bulletinSummarySchema), nextCursor: z.string().nullable() }).meta({ id: 'BulletinPage' });
export type BulletinPage = z.infer<typeof bulletinPageSchema>;
/** The page of `GET /v1/bulletins/closed` and of `GET /v1/bulletins/companies`. */
export const bulletinPageQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type BulletinPageQuery = z.infer<typeof bulletinPageQuerySchema>;

/**
 * `GET /v1/bulletins/:id`. `companies`: those it is for, by name, `null` when it is for every one. `widgets`: every widget of the organization with the components of the
 * bulletin that it shows; with none, its customers do not see it.
 */
export const bulletinSchema = z
  .object({
    ...bulletinFields,
    companies: z.array(bulletinCompanySchema).nullable(),
    draftText: z.string().nullable(),
    updates: z.array(bulletinUpdateSchema),
    widgets: z.array(z.object({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id, name: z.string(), products: z.array(z.string()), componentIds: z.array(id) })),
  })
  .meta({ id: 'Bulletin' });
export type Bulletin = z.infer<typeof bulletinSchema>;

/** The version the bulletin is left with. */
export const bulletinSavedSchema = z.object({ version: z.int() }).meta({ id: 'BulletinSaved' });
export type BulletinSaved = z.infer<typeof bulletinSavedSchema>;
export const bulletinCreatedSchema = z.object({ id, version: z.int() }).meta({ id: 'BulletinCreated' });
export type BulletinCreated = z.infer<typeof bulletinCreatedSchema>;

/** The version the caller read: 409 `CONCURRENT_MODIFICATION` when somebody changed the bulletin since. */
const expectedVersion = z.int().min(1);
const bulletinText = z.string().trim().normalize('NFC').max(2000);
/** The limits are those of `apps/api/src/bulletins/domain/bulletin.ts`; a catalog has 20 groups of 30 components, and as many without a group. */
const description = {
  title: z.string().trim().normalize('NFC').min(1).max(150),
  components: z.array(z.strictObject({ componentId: id, impact: componentImpactSchema })).max(630),
  audience: bulletinAudienceSchema,
};
const draft = { ...description, startedAt: instant.nullable(), stage: incidentStageSchema.exclude(['RESOLVED']), text: bulletinText };

/** A draft needs a title only; what it lacks is asked when it is published. */
export const createBulletinRequestSchema = z.strictObject(draft).meta({ id: 'CreateBulletinRequest' });
export type CreateBulletinRequest = z.infer<typeof createBulletinRequestSchema>;
export const saveBulletinDraftRequestSchema = z.strictObject({ expectedVersion, ...draft }).meta({ id: 'SaveBulletinDraftRequest' });
export type SaveBulletinDraftRequest = z.infer<typeof saveBulletinDraftRequestSchema>;
/** Publishing or discarding what was read, and nothing else. */
export const changeBulletinRequestSchema = z.strictObject({ expectedVersion }).meta({ id: 'ChangeBulletinRequest' });
export type ChangeBulletinRequest = z.infer<typeof changeBulletinRequestSchema>;
export const describeBulletinRequestSchema = z
  .strictObject({ expectedVersion, ...description, components: description.components.min(1) })
  .meta({ id: 'DescribeBulletinRequest' });
export type DescribeBulletinRequest = z.infer<typeof describeBulletinRequestSchema>;
export const postBulletinUpdateRequestSchema = z.strictObject({ expectedVersion, stage: incidentStageSchema, text: bulletinText.min(1) }).meta({ id: 'PostBulletinUpdateRequest' });
export type PostBulletinUpdateRequest = z.infer<typeof postBulletinUpdateRequestSchema>;
export const correctBulletinUpdateRequestSchema = z.strictObject({ expectedVersion, text: bulletinText.min(1) }).meta({ id: 'CorrectBulletinUpdateRequest' });
export type CorrectBulletinUpdateRequest = z.infer<typeof correctBulletinUpdateRequestSchema>;

/**
 * `GET /v1/me/bulletins` (ADR-0173 §4): what the customers of a widget see, the open ones first and then those resolved in the last 24 hours, each newest first. Only the
 * components that widget shows, with `groupName` only when it shows more than one group. A response schema is an allowlist: never who wrote it, a widget or a product.
 */
export const customerBulletinSchema = z
  .object({
    id,
    kind: z.enum(['INCIDENT']),
    title: z.string(),
    stage: incidentStageSchema,
    components: z.array(z.object({ name: z.string(), groupName: z.string().nullable(), impact: componentImpactSchema })),
    startedAt: instant,
    publishedAt: instant,
    closedAt: instant.nullable(),
    updates: z.array(z.object({ id, stage: incidentStageSchema, text: z.string(), at: instant, edited: z.boolean() })),
  })
  .meta({ id: 'CustomerBulletin' });
export type CustomerBulletin = z.infer<typeof customerBulletinSchema>;
export const customerBulletinListSchema = z.object({ items: z.array(customerBulletinSchema) }).meta({ id: 'CustomerBulletinList' });
export type CustomerBulletinList = z.infer<typeof customerBulletinListSchema>;
