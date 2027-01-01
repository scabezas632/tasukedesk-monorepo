import { z } from 'zod';
import { frozenMark } from './frozen-data.js';
import { fewNamesSchema } from './few-names.js';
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
/**
 * ADR-0173 §3: from the open bulletins, the mildest first. `OPERATIONAL`: no problem was reported, which is not a measure of anything. `MAINTENANCE`: one that was told is under
 * way.
 */
export const componentStateSchema = z.enum(['OPERATIONAL', 'MAINTENANCE', ...componentImpactSchema.options]);
export type ComponentState = z.infer<typeof componentStateSchema>;

const componentFields = { id, name: z.string(), description: z.string().optional(), state: componentStateSchema };

/**
 * `GET /v1/service-components`: the groups in order with their components, the components without a group, and the widgets of the organization. `onStatusPage`: whether the public page of
 * the group is on (§8), and `ungroupedOnStatusPage`, whether the general one shows those without a group: whoever has the link sees them. A response schema is an allowlist.
 */
export const serviceCatalogSchema = z
  .object({
    groups: z.array(z.object({ id, name: z.string(), visibility: componentVisibilitySchema, onStatusPage: z.boolean(), state: componentStateSchema, components: z.array(z.object(componentFields)) })),
    components: z.array(z.object({ ...componentFields, visibility: componentVisibilitySchema })),
    widgets: z.array(z.object({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id, name: z.string(), products: z.array(z.string()) })),
    ungroupedOnStatusPage: z.boolean(),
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
/** Those of a maintenance. No hour changes one: somebody says it. `FINISHED` closes it. */
export const maintenanceStageSchema = z.enum(['SCHEDULED', 'IN_PROGRESS', 'FINISHED']);
export type MaintenanceStage = z.infer<typeof maintenanceStageSchema>;
/** Of either kind. */
export const bulletinStageSchema = z.enum([...incidentStageSchema.options, ...maintenanceStageSchema.options]);
export type BulletinStage = z.infer<typeof bulletinStageSchema>;
/** Something fails now, or it will stop for a while on purpose. */
export const bulletinKindSchema = z.enum(['INCIDENT', 'MAINTENANCE']);
export type BulletinKind = z.infer<typeof bulletinKindSchema>;

/** Somebody of the team, for the panel only; `displayName` is `null` when the organization no longer has them. Never an e-mail. */
export const bulletinPersonSchema = z.object({ agentId: id, displayName: z.string().nullable() }).meta({ id: 'BulletinPerson' });

export const bulletinUpdateSchema = z
  .object({ id, stage: bulletinStageSchema, text: z.string(), at: instant, author: bulletinPersonSchema, editedAt: instant.nullable() })
  .meta({ id: 'BulletinUpdate' });
export type BulletinUpdate = z.infer<typeof bulletinUpdateSchema>;

/**
 * `impact`: `null` in a maintenance, which stops what works, and in a draft while nobody chose it. `archived`: the component was deleted from the catalog and cannot be named any more; a draft that names it is not
 * published until it leaves.
 */
export const bulletinComponentSchema = z
  .object({ id, name: z.string(), groupName: z.string().nullable(), impact: componentImpactSchema.nullable(), archived: z.boolean() })
  .meta({ id: 'BulletinComponent' });

/** When a maintenance is: only a draft may lack its hours. `visibleFrom`: since when its customers see it, `null` when it is since it is published; if it begins before, since then. */
export const bulletinScheduleSchema = z.object({ startsAt: instant.nullable(), endsAt: instant.nullable(), visibleFrom: instant.nullable() }).meta({ id: 'BulletinSchedule' });
export type BulletinSchedule = z.infer<typeof bulletinScheduleSchema>;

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

/** ADR-0173 §5: how many of the tickets linked to a bulletin are of one product, and how many of them are neither solved nor closed. Each product answers its own. */
export const bulletinLinkedProductSchema = z.object({ productId: id, productName: z.string(), count: z.int(), openCount: z.int() }).meta({ id: 'BulletinLinkedProduct' });
export type BulletinLinkedProduct = z.infer<typeof bulletinLinkedProductSchema>;

const bulletinFields = {
  id,
  /** What the next change names. */
  version: z.int(),
  kind: bulletinKindSchema,
  /** Empty while nobody titled a draft that the monitoring prepared. */
  title: z.string(),
  stage: bulletinStageSchema,
  components: z.array(bulletinComponentSchema),
  /** Of an incident. */
  startedAt: instant.nullable(),
  /** Of a maintenance; `null` in an incident. */
  schedule: bulletinScheduleSchema.nullable(),
  createdAt: instant,
  /** ADR-0173 §6: `null` when the monitoring prepared it. */
  createdBy: bulletinPersonSchema.nullable(),
  /** The monitoring prepared it and nobody saved it since: what it says is not of a person. */
  untouched: z.boolean(),
  /** `null`: a draft, or one that was discarded, which no customer sees. */
  publishedAt: instant.nullable(),
  closedAt: instant.nullable(),
  /**
   * ADR-0173 §6: a draft that nobody published and was discarded stays in the history, as it was. `by`: `null` when nobody did it. `into`: the incident that it was joined to
   * (`POST .../joined-drafts`), which has its alerts now: one that was is in no list. `null` in any other bulletin.
   */
  discarded: z.object({ at: instant, by: bulletinPersonSchema.nullable(), into: id.nullable() }).nullable(),
  /** ADR-0173 §4: how many customers said that an incident happens to them too; `null` in a draft and in a maintenance. */
  affectedCount: z.int().nullable(),
  /** ADR-0173 §5: how many tickets are linked to it, of every product and without the discarded ones; `null` in a draft. Which ones they are, only Desk says (`GET /v1/tickets?bulletinId=`). */
  linkedTicketCount: z.int().nullable(),
};

/**
 * ADR-0173 §6: what the monitoring said of an incident, for the team only. `sources`: the connections its alerts came by, by name. `recoveredAt`: since when none is active,
 * `null` while one is. `discardsAt`: when a draft that the monitoring prepared is discarded by itself; `null` while an alert is active, and of any other bulletin.
 */
const alertsFields = { sources: z.array(z.string()), total: z.int(), active: z.int(), firstFiredAt: instant, recoveredAt: instant.nullable(), discardsAt: instant.nullable() };
export const bulletinAlertsSummarySchema = z.object({ ...alertsFields, services: fewNamesSchema }).meta({ id: 'BulletinAlertsSummary' });
export type BulletinAlertsSummary = z.infer<typeof bulletinAlertsSummarySchema>;
/**
 * `services`: all those its alerts name, in the order they came, each since the first alert that named it. `id`: the one it has in the services of the monitoring, `null` when it
 * is not there any more; `componentIds`: what a customer notices when it fails, of what is still offered; empty while nobody said it. `suggestions`: the components that its
 * active alerts bring and it does not name, each with the services that bring it and since when, for a person to add or to ignore (`PUT .../ignored-components/:componentId`);
 * none once it is over. `latest`: the last 100 alerts, the newest first; `source` is its connection, by name, and `identifier` the one its tool gave it. All of it is somebody
 * else's text: show it as plain text.
 */
export const bulletinAlertsSchema = z
  .object({
    ...alertsFields,
    services: z.array(z.object({ id: id.nullable(), name: z.string(), componentIds: z.array(id), since: instant })),
    suggestions: z.array(z.object({ componentId: id, services: fewNamesSchema, since: instant })),
    latest: z.array(
      z.object({ id, source: z.string().nullable(), identifier: z.string(), services: fewNamesSchema, firstFiredAt: instant, lastFiredAt: instant, times: z.int(), recoveredAt: instant.nullable() }),
    ),
  })
  .meta({ id: 'BulletinAlerts' });
export type BulletinAlerts = z.infer<typeof bulletinAlertsSchema>;

/** `companyCount`: how many companies it is for, `null` when it is for every one. `alerts`: `null` when no alert is of it. */
export const bulletinSummarySchema = z
  .object({ ...bulletinFields, companyCount: z.int().nullable(), lastUpdate: bulletinUpdateSchema.nullable(), alerts: bulletinAlertsSummarySchema.nullable() })
  .meta({ id: 'BulletinSummary' });
export type BulletinSummary = z.infer<typeof bulletinSummarySchema>;

/** `GET /v1/bulletins`: the open ones and the drafts, newest first, and how many are closed and how many drafts were discarded. */
export const bulletinBoardSchema = z
  .object({ open: z.array(bulletinSummarySchema), drafts: z.array(bulletinSummarySchema), closedCount: z.int(), discardedCount: z.int() })
  .meta({ id: 'BulletinBoard' });
export type BulletinBoard = z.infer<typeof bulletinBoardSchema>;

export const bulletinPageSchema = z.object({ items: z.array(bulletinSummarySchema), nextCursor: z.string().nullable() }).meta({ id: 'BulletinPage' });
export type BulletinPage = z.infer<typeof bulletinPageSchema>;
/** The page of `GET /v1/bulletins/closed`, `GET /v1/bulletins/discarded`, `GET /v1/bulletins/companies` and `GET /v1/bulletins/:id/affected-contacts`. */
export const bulletinPageQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type BulletinPageQuery = z.infer<typeof bulletinPageQuerySchema>;

/**
 * `GET /v1/bulletins/:id`. `companies`: those it is for, by name, `null` when it is for every one. `widgets`: every widget of the organization with the components of the
 * bulletin that it shows; with none, its customers do not see it. `statusPages`: the public pages that are on and have something to show (§8), the general one last and without
 * `groupId` nor `name`; `shown`, whether whoever has its link reads the bulletin there, or would once it is published. `canSeeAffected`: whether `affected-contacts` says anything to the
 * caller of this bulletin. `linkedProducts`: the products of the linked tickets, the one with the most first, whether the caller has a role in them or not; none in a draft. `alerts`:
 * `null` when no alert is of it.
 */
export const bulletinSchema = z
  .object({
    ...bulletinFields,
    companies: z.array(bulletinCompanySchema).nullable(),
    draftText: z.string().nullable(),
    updates: z.array(bulletinUpdateSchema),
    widgets: z.array(z.object({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id, name: z.string(), products: z.array(z.string()), componentIds: z.array(id) })),
    statusPages: z.array(z.object({ groupId: id.nullable(), name: z.string().nullable(), componentIds: z.array(id), shown: z.boolean() })),
    canSeeAffected: z.boolean(),
    linkedProducts: z.array(bulletinLinkedProductSchema),
    alerts: bulletinAlertsSchema.nullable(),
  })
  .meta({ id: 'Bulletin' });
export type Bulletin = z.infer<typeof bulletinSchema>;

/** A customer who said «Me pasa lo mismo», and when. Never their address: the contact has its own rule for it (ADR-0057). */
export const bulletinAffectedContactSchema = z.object({ contactId: id, displayName: z.string(), companyName: z.string().nullable(), at: instant, ...frozenMark }).meta({ id: 'BulletinAffectedContact' });
export type BulletinAffectedContact = z.infer<typeof bulletinAffectedContactSchema>;
/**
 * `GET /v1/bulletins/:id/affected-contacts` (ADR-0173 §10), for the help desk only: those a product of theirs knows, who said it last before the others. `total`: how many those are
 * in every page. `others`: how many more said it, whom no product of theirs knows or who were already forgotten.
 */
export const bulletinAffectedContactPageSchema = z
  .object({ total: z.int(), others: z.int(), items: z.array(bulletinAffectedContactSchema), nextCursor: z.string().nullable() })
  .meta({ id: 'BulletinAffectedContactPage' });
export type BulletinAffectedContactPage = z.infer<typeof bulletinAffectedContactPageSchema>;

/** The version the bulletin is left with. */
export const bulletinSavedSchema = z.object({ version: z.int() }).meta({ id: 'BulletinSaved' });
export type BulletinSaved = z.infer<typeof bulletinSavedSchema>;
export const bulletinCreatedSchema = z.object({ id, version: z.int() }).meta({ id: 'BulletinCreated' });
export type BulletinCreated = z.infer<typeof bulletinCreatedSchema>;

/** The version the caller read: 409 `CONCURRENT_MODIFICATION` when somebody changed the bulletin since. */
const expectedVersion = z.int().min(1);
const bulletinText = z.string().trim().normalize('NFC').max(2000);
/** The limits are those of `apps/api/src/bulletins/domain/bulletin.ts`; a catalog has 20 groups of 30 components, and as many without a group. */
const described = { title: z.string().trim().normalize('NFC').min(1).max(150), audience: bulletinAudienceSchema };
const incident = { kind: z.literal('INCIDENT'), ...described, components: z.array(z.strictObject({ componentId: id, impact: componentImpactSchema })).max(630) };
const maintenance = { kind: z.literal('MAINTENANCE'), ...described, components: z.array(z.strictObject({ componentId: id })).max(630) };
/** `impact`: `null` while nobody chose it, as in what the monitoring prepares (§6): publishing asks for it. */
const draftComponents = z.array(z.strictObject({ componentId: id, impact: componentImpactSchema.nullable() })).max(630);
const incidentDraft = { ...incident, components: draftComponents, startedAt: instant.nullable(), stage: incidentStageSchema.exclude(['RESOLVED']), text: bulletinText };
const maintenanceDraft = { ...maintenance, schedule: z.strictObject({ startsAt: instant.nullable(), endsAt: instant.nullable(), visibleFrom: instant.nullable() }), text: bulletinText };

/** A draft needs a title only; what it lacks is asked when it is published. A maintenance is born `SCHEDULED`. */
export const createBulletinRequestSchema = z.discriminatedUnion('kind', [z.strictObject(incidentDraft), z.strictObject(maintenanceDraft)]).meta({ id: 'CreateBulletinRequest' });
export type CreateBulletinRequest = z.infer<typeof createBulletinRequestSchema>;
/** Replaces the draft, its kind included, unless it has alerts: then it stays an incident. Only one that the monitoring prepared may have no title yet. Else, 422 `INVALID_BULLETIN_DATA`. */
export const saveBulletinDraftRequestSchema = z
  .discriminatedUnion('kind', [z.strictObject({ expectedVersion, ...incidentDraft, title: z.string().trim().normalize('NFC').max(150) }), z.strictObject({ expectedVersion, ...maintenanceDraft })])
  .meta({ id: 'SaveBulletinDraftRequest' });
export type SaveBulletinDraftRequest = z.infer<typeof saveBulletinDraftRequestSchema>;
/** Publishing or discarding what was read, and nothing else. */
export const changeBulletinRequestSchema = z.strictObject({ expectedVersion }).meta({ id: 'ChangeBulletinRequest' });
export type ChangeBulletinRequest = z.infer<typeof changeBulletinRequestSchema>;
/** The drafts that become part of another incident, each with the version of it that was read. Of the one that stays none is asked: what somebody wrote in it stays. */
export const joinDraftsRequestSchema = z.strictObject({ drafts: z.array(z.strictObject({ id, expectedVersion })).min(1).max(50) }).meta({ id: 'JoinDraftsRequest' });
export type JoinDraftsRequest = z.infer<typeof joinDraftsRequestSchema>;
/** `kind` is that of the bulletin, which is one or the other for good once it is published. */
export const describeBulletinRequestSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ expectedVersion, ...incident, components: incident.components.min(1) }),
    z.strictObject({ expectedVersion, ...maintenance, components: maintenance.components.min(1), schedule: z.strictObject({ startsAt: instant, endsAt: instant, visibleFrom: instant.nullable() }) }),
  ])
  .meta({ id: 'DescribeBulletinRequest' });
export type DescribeBulletinRequest = z.infer<typeof describeBulletinRequestSchema>;
/** A stage of the kind of the bulletin. */
export const postBulletinUpdateRequestSchema = z.strictObject({ expectedVersion, stage: bulletinStageSchema, text: bulletinText.min(1) }).meta({ id: 'PostBulletinUpdateRequest' });
export type PostBulletinUpdateRequest = z.infer<typeof postBulletinUpdateRequestSchema>;
export const correctBulletinUpdateRequestSchema = z.strictObject({ expectedVersion, text: bulletinText.min(1) }).meta({ id: 'CorrectBulletinUpdateRequest' });
export type CorrectBulletinUpdateRequest = z.infer<typeof correctBulletinUpdateRequestSchema>;

/**
 * `GET /v1/me/bulletins` (ADR-0173 §4): what the customers of a widget see: the open incidents, newest first; those resolved in the last 24 hours; the maintenances, the one that
 * starts first before the others; and those finished in the last 24 hours. Only the components that widget shows, with `groupName` only when it shows more than one group. A
 * response schema is an allowlist: never who wrote it, a widget or a product, since when it is seen, nor how many it happens to.
 */
export const customerBulletinSchema = z
  .object({
    id,
    kind: bulletinKindSchema,
    title: z.string(),
    stage: bulletinStageSchema,
    /** `impact`: `null` in a maintenance. */
    components: z.array(z.object({ name: z.string(), groupName: z.string().nullable(), impact: componentImpactSchema.nullable() })),
    /** Of an incident. */
    startedAt: instant.nullable(),
    /** Of a maintenance; `null` in an incident. */
    schedule: z.object({ startsAt: instant, endsAt: instant }).nullable(),
    publishedAt: instant,
    closedAt: instant.nullable(),
    updates: z.array(z.object({ id, stage: bulletinStageSchema, text: z.string(), at: instant, edited: z.boolean() })),
    /** Whether this customer already said that it happens to them too (`PUT /v1/me/bulletins/:bulletinId/affected`). */
    affected: z.boolean(),
  })
  .meta({ id: 'CustomerBulletin' });
export type CustomerBulletin = z.infer<typeof customerBulletinSchema>;
export const customerBulletinListSchema = z.object({ items: z.array(customerBulletinSchema) }).meta({ id: 'CustomerBulletinList' });
export type CustomerBulletinList = z.infer<typeof customerBulletinListSchema>;
