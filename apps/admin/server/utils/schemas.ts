import { CourseDrawing, CourseDrawingVariant, MAX_MARKDOWN_MESSAGE_BODY, TagColor, TasuCategory } from '@tasuke/sdk';
import { z } from 'zod';
import type { ZodError } from 'zod';
import { MAX_ACTION_LIMIT_PER_HOUR, MIN_ACTION_LIMIT_PER_HOUR } from '../../shared/utils/mcp-action-limit';
import { MAX_REPLY_LIMIT_PER_HOUR, MIN_REPLY_LIMIT_PER_HOUR } from '../../shared/utils/mcp-reply-limit';

/**
 * The shape of what the browser may send to the BFF. Only malformed requests are refused here; authorization, invariants and the workflow are the API's job (golden rule 9).
 * Every object is strict: a parameter the panel does not know is not passed on.
 */
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
export const uuid = z.string().regex(UUID);

export const STATUS_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const;
export const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
/** `INTERNAL`: an internal request opened from another ticket (ADR-0110 §2). */
export const SOURCES = ['WEB', 'EMAIL', 'API', 'INTERNAL'] as const;
export const DISCARD_REASONS = ['SPAM', 'AUTOMATED', 'NOT_SUPPORT'] as const;
/** ADR-0121 §1: the roles of a product, the read-only VIEWER below AGENT. */
const PRODUCT_ROLES = ['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const;
/** The roles that work tickets: the least role of a workflow edge and of the time in status report never is a VIEWER (ADR-0121 §5), who changes no status. */
const WORKING_ROLES = ['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const;

/** A filter of the list that takes several values: the parameter repeated (`?priority=HIGH&priority=URGENT`), one value read as a list of one. The API bounds how many. */
const oneOrMany = <T extends z.ZodType>(value: T) => z.preprocess((raw: unknown): unknown[] => (Array.isArray(raw) ? (raw as unknown[]) : [raw]), z.array(value).min(1));

/** ADR-0118 §10: one clause by custom field value, `<fieldId>:<op>:<value>`; the API checks the operator against the field's type. */
const customFieldClause = z.string().regex(new RegExp(`^${UUID.source.slice(1, -1)}:(is|includes|gte|lte):.{1,100}$`));

/** ADR-0173 §5: the tickets linked to one bulletin, or to none. */
const bulletinFilter = z.union([z.literal('none'), uuid]);

/** `GET /api/tickets`: the filters, sort and cursor of `GET /v1/tickets`. `discarded=false` is the default, so only `true` is a filter. */
export const ticketListQuery = z
  .object({
    productId: uuid.optional(),
    ownerTeamId: oneOrMany(uuid).optional(),
    statusCategory: oneOrMany(z.enum(STATUS_CATEGORIES)).optional(),
    /** ADR-0064 §3: the tickets of one status, a column of the board. */
    statusId: uuid.optional(),
    assignee: oneOrMany(z.union([z.enum(['me', 'unassigned']), uuid])).optional(),
    /** ADR-0161 §9: the order by a column, its direction and, for a custom field, which one. The API says which go together. */
    sort: z.enum(['newest', 'oldest', 'priority', 'triage', 'due', 'subject', 'status', 'assignee', 'lastMessage', 'customField']).optional(),
    direction: z.enum(['asc', 'desc']).optional(),
    sortCustomFieldId: uuid.optional(),
    number: z.string().regex(/^[A-Z]{2,5}-[1-9][0-9]{0,14}$/).optional(),
    /** ADR-0078 §5: the number an imported ticket had in Zendesk. */
    zendeskNumber: z.string().regex(/^[1-9][0-9]{0,18}$/).optional(),
    priority: oneOrMany(z.enum(PRIORITIES)).optional(),
    /** Where the tickets came from: any of these sources. */
    source: oneOrMany(z.enum(SOURCES)).optional(),
    topicId: oneOrMany(uuid).optional(),
    topicScope: z.enum(['topic', 'subtree']).optional(),
    /** ADR-0091 §4: tickets with any of these tags, and tickets whose company has any of these tags in the product. */
    tagId: oneOrMany(uuid).optional(),
    companyTagId: oneOrMany(uuid).optional(),
    companyId: uuid.optional(),
    contactId: uuid.optional(),
    bulletinId: bulletinFilter.optional(),
    discarded: z.literal('true').optional(),
    /** ADR-0058 §4: «Vencidos». */
    breached: z.literal('true').optional(),
    /** ADR-0159 §6: «En riesgo» without the breached ones, and (ADR-0074 §1) the tickets of either. */
    slaAtRiskOnly: z.literal('true').optional(),
    slaAtRisk: z.literal('true').optional(),
    /** ADR-0128 §4: the ranges of creation and of the last resolution, ISO instants with their offset. */
    createdFrom: z.iso.datetime({ offset: true }).optional(),
    createdTo: z.iso.datetime({ offset: true }).optional(),
    solvedFrom: z.iso.datetime({ offset: true }).optional(),
    solvedTo: z.iso.datetime({ offset: true }).optional(),
    /** ADR-0118 §10: the clauses by custom field value, and the fields whose values the rows carry for the columns. */
    customField: oneOrMany(customFieldClause).optional(),
    customFieldColumn: oneOrMany(uuid).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();

/** At most this many statuses are counted in one request (the API's bound). */
export const MAX_COUNTED_STATUSES = 50;
const STATUS_ID_LIST = new RegExp(`^${UUID.source.slice(1, -1)}(,${UUID.source.slice(1, -1)}){0,${MAX_COUNTED_STATUSES - 1}}$`);

/**
 * `GET /api/tickets/status-counts` (ADR-0064 §5): the filters of the list without its cursor, sort or limit, the product always named, and the statuses to count as one
 * comma-joined list of ids.
 */
export const ticketStatusCountsQuery = ticketListQuery
  .omit({ statusId: true, sort: true, direction: true, sortCustomFieldId: true, limit: true, cursor: true, customFieldColumn: true })
  .extend({ productId: uuid, statusIds: z.string().regex(STATUS_ID_LIST).optional() })
  .strict();

/**
 * A note or a reply: its markdown (ADR-0087: the closed subset, at most the SDK's limit on the stored markdown) and the files uploaded for it (ADR-0049); with a file the
 * text may be empty, without one it may not. The API judges the subset and the files (how
 * many, how big, whose); the visibility, the author and the signature are the API's too.
 */
export const noteBody = z
  .object({ body: z.string().max(MAX_MARKDOWN_MESSAGE_BODY), attachmentIds: z.array(uuid).max(100).optional() })
  .strict()
  .refine((value) => value.body.trim() !== '' || (value.attachmentIds?.length ?? 0) > 0, { path: ['body'] });
/**
 * ADR-0141 §3, §4: the addresses a change of the copy adds and removes, as the agent typed them (at most 50 each, ADR-0048 §4). The API judges the addresses (valid, not the contact,
 * not a support mailbox) and who may change the copy; this only keeps the shape.
 */
const copyAddresses = z.array(z.string().min(1).max(320)).max(50);
export const copyChange = z.object({ add: copyAddresses.optional(), remove: copyAddresses.optional() }).strict();
/** `PATCH /api/tickets/:id/participants`: the same change, made at once from the «En copia» row. */
export const participantsBody = copyChange;
/**
 * A reply to the customer (ADR-0008): the shape of a note, and the mark «Esperar respuesta del cliente» (ADR-0058 §3), which only the API judges (it applies while the
 * ticket has open escalations).
 */
export const replyBody = z
  .object({ body: z.string().max(MAX_MARKDOWN_MESSAGE_BODY), attachmentIds: z.array(uuid).max(100).optional(), awaitCustomerReply: z.boolean().optional(), cc: copyChange.optional(), includeConversation: z.boolean().optional(), requestMissingFields: z.boolean().optional() })
  .strict()
  .refine((value) => value.body.trim() !== '' || (value.attachmentIds?.length ?? 0) > 0, { path: ['body'] });
/** ADR-0048 §8: the reply settings of a product, as the API takes them (the API judges the smart fields of the signature). */
/** ADR-0086: satisfaction survey product settings, as the API takes them. */
export const satisfactionSurveyBody = z
  .object({
    enabled: z.boolean(),
    delayHours: z.number().int().min(1).max(24 * 30),
    frequencyCapDays: z.number().int().min(0).max(365),
    scale: z.enum(['THUMBS', 'ONE_TO_THREE', 'ONE_TO_FIVE']),
    // ADR-0089 §2: reasons are archived, never removed; `archived` left out keeps the stored mark. Up to 100 in all; the API keeps 20 active.
    lowRatingReasons: z.array(z.object({ id: uuid, text: z.string().trim().normalize('NFC').min(1).max(120), archived: z.boolean().optional() }).strict()).max(100),
    lowRatingBellEnabled: z.boolean(),
    // ADR-0089 §3: the least role that sees the CSAT report; left out, the API keeps the product's current one.
    reportMinimumRole: z.enum(PRODUCT_ROLES).optional(), // ADR-0121 §5: the VIEWER may be the least role that sees the CSAT report
    // ADR-0086 §11: the companies and topics that never receive the survey, up to 100 each; left out, the API keeps the product's current lists.
    excludedCompanyIds: z.array(uuid).max(100).optional(),
    excludedTopicIds: z.array(uuid).max(100).optional(),
    template: z.string().trim().normalize('NFC').max(2000).nullable(),
  })
  .strict();

export const satisfactionSurveySuppressedBody = z.object({ suppressed: z.boolean() }).strict();

export const replySettingsBody = z
  .object({
    undoWindowSeconds: z.number().int().min(0).max(60),
    senderName: z.enum(['AGENT_AND_PRODUCT', 'PRODUCT_ONLY']),
    /** Characters of the trimmed NFC markdown (code points), as the API counts them (ADR-0087 A3). */
    signature: z.string().trim().normalize('NFC').max(2000).nullable(),
    customerLanguage: z.enum(['es', 'en']),
    /** ADR-0073 §3: optional, as the API takes it; a product that never chose reads as `NONE`. */
    quoteMode: z.enum(['NONE', 'LAST_CUSTOMER_MESSAGE']).optional(),
  })
  .strict();
/**
 * ADR-0058: the PRODUCT_ADMIN replaces the whole SLA of a product, the shape `PUT /v1/products/:productId/sla` takes (whole business minutes from 1 to a year, `HH:MM`
 * times, ISO dates, levels from 2, the same bounds on the lists). Whether the calendar holds (a known zone, real times, no overlap, some opening hours) and whether
 * each level is used once are the API's to say (422 INVALID_SLA_SETTINGS).
 */
const slaMinutes = z.number().int().min(1).max(525_600);
const slaDay = z.array(z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) }).strict()).max(12);
const slaPriorities = <T extends z.ZodType>(target: T) => z.object({ URGENT: target, HIGH: target, NORMAL: target, LOW: target }).strict();
const slaLevelTargets = slaPriorities(z.object({ takeMinutes: slaMinutes, resolveMinutes: slaMinutes }).strict());
const slaTargets = {
  customerTargets: slaPriorities(z.object({ firstResponseMinutes: slaMinutes, resolutionMinutes: slaMinutes }).strict()),
  defaultLevelTargets: slaLevelTargets,
  levelTargets: z.array(z.object({ level: z.number().int().min(2), targets: slaLevelTargets }).strict()).max(20),
};
export const slaBody = z
  .object({
    enabled: z.boolean(),
    pauseOnHold: z.boolean(),
    /** ADR-0135 §1: optional, the API reads an omitted switch as on. */
    measureFirstResponse: z.boolean().optional(),
    /** ADR-0136 §5: optional, the API reads an omitted list as empty; it checks that each is an escalated team of the product. */
    unmeasuredTakeTeamIds: z.array(z.uuid()).max(200).optional(),
    calendar: z
      .object({
        timeZone: z.string().min(1).max(64),
        weeklySchedule: z
          .object({ MONDAY: slaDay.optional(), TUESDAY: slaDay.optional(), WEDNESDAY: slaDay.optional(), THURSDAY: slaDay.optional(), FRIDAY: slaDay.optional(), SATURDAY: slaDay.optional(), SUNDAY: slaDay.optional() })
          .strict(),
        holidays: z.array(z.iso.date()).max(400),
      })
      .strict(),
    ...slaTargets,
  })
  .strict();
/**
 * ADR-0060: an SLA policy of a product, its name and its targets with the shape of the SLA's. The name is bounded as the API reads it (1 to 200 characters); its rules (1 to 60
 * once trimmed, unique in the product) are the API's to say (422 INVALID_SLA_POLICY_NAME, 409 SLA_POLICY_NAME_TAKEN).
 */
export const slaPolicyBody = z.object({ name: z.string().min(1).max(200), ...slaTargets }).strict();
export const slaPolicyParams = z.object({ productId: uuid, policyId: uuid });
export const automationRuleParams = z.object({ productId: uuid, ruleId: uuid });
export const defaultSlaPolicyBody = z.object({ policyId: uuid }).strict();
/** ADR-0060 §3: a company of the organization gets a policy of the product, or `null` for the default one. */
export const companySlaPolicyBody = z.object({ policyId: uuid.nullable() }).strict();
export const productCompanyParams = z.object({ productId: uuid, companyId: uuid });
export const priorityBody = z.object({ priority: z.enum(PRIORITIES) }).strict();
/** ADR-0042: any topic of the product's tree; a change never takes it out (product decision, 2026-10-09). Whether it is an active topic of the ticket's product is the API's. */
export const topicBody = z.object({ topicId: uuid }).strict();
/** `PUT /api/tickets/:id/bulletin`: the bulletin of the ticket, `null` for none. */
export const ticketBulletinBody = z.object({ bulletinId: uuid.nullable() }).strict();
/** Free text is measured in characters of its NFC form, as the API counts it (product decision, 2026-10-09): the BFF never refuses what the API takes. */
const freeText = (max: number) => z.string().trim().normalize('NFC').min(1).max(max);
export const subjectBody = z.object({ subject: freeText(200).nullable() }).strict();
/** ADR-0063 §3: `null` takes the ticket away from who has it. */
export const assigneeBody = z.object({ agentId: uuid.nullable() }).strict();
/** ADR-0110 §3: `confirmOpenDependencies` resolves a ticket even though it has open dependencies, once the agent ticked «Resolver de todas formas». */
export const transitionBody = z.object({ statusId: uuid, confirmOpenDependencies: z.boolean().optional() }).strict();
export const discardBody = z.object({ reason: z.enum(DISCARD_REASONS) }).strict();
/**
 * ADR-0095 section 9: move a ticket to another product. The reason is free text of 1 to 2000 characters, as the API counts it; the internal notes to carry are at most 50 ids.
 * Which product takes it, which topic is active there and which notes may cross are the API's to say.
 */
export const productMoveBody = z
  .object({
    productId: uuid,
    reason: freeText(2000),
    topicId: uuid.optional(),
    noteIds: z.array(uuid).max(50).optional(),
    expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .strict();

/**
 * ADR-0095 section 10: split a message into a ticket of another product. The body is optional: without a product it is the split of always. With one, the reason (1 to 2000
 * characters, as the API counts it) is required here; a topic or a reason without a product is refused, since the split of always takes neither. Whether the product is
 * another one, takes tickets and has that topic is the API's to say.
 */
export const splitBody = z
  .object({ productId: uuid.optional(), topicId: uuid.optional(), reason: freeText(2000).optional() })
  .strict()
  .refine((value) => (value.productId === undefined ? value.topicId === undefined && value.reason === undefined : value.reason !== undefined), { path: ['reason'] });

const configName = freeText(100);
const teamLevel = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const CUSTOMER_ALGORITHMS = ['RS256', 'ES256', 'EdDSA'] as const;

/** The configuration of a product (docs/04, slice 8b). Shape only: the product administrator's rights and every invariant (one help desk, a unique name, a status the workflow uses) are the API's. */
export const createTeamBody = z.object({ name: configName, level: teamLevel }).strict();
/** `POST /api/products` (ADR-0017, ADR-0018, ADR-0030 §4): the panel always says whether its creator becomes the owner, so the choice is never left to a default. */
// ADR-0058 §8: the IANA zone of the product's SLA calendar is required; whether the zone exists is the API's to say (INVALID_PRODUCT_DATA).
export const createProductBody = z.object({ name: configName, prefix: z.string().regex(/^[A-Z]{2,5}$/), timeZone: z.string().min(1).max(64), ownerMembership: z.boolean() }).strict();
export const teamLevelBody = z.object({ level: teamLevel }).strict();
export const teamMemberBody = z.object({ agentId: uuid }).strict();
export const addStatusBody = z.object({ name: configName, category: z.enum(STATUS_CATEGORIES) }).strict();
export const nameBody = z.object({ name: configName }).strict();
/** A topic of the tree (ADR-0042): under a parent, or a root without one. Whether the parent is an active topic of the product and the level is allowed is the API's. */
export const addTopicBody = z.object({ name: configName, parentTopicId: uuid.nullable().optional() }).strict();
export const moveTopicBody = z.object({ parentTopicId: uuid.nullable() }).strict();
/**
 * ADR-0091 §1: a tag of the product's catalog, its name (1 to 50 characters, as the API counts them) and a color of the fixed palette or none. A unique name, the cap of the catalog
 * and who may change it are the API's.
 */
const tagColor = z.enum(TagColor);
const tagName = freeText(50);
export const addTagBody = z.object({ name: tagName, color: tagColor.nullable().optional() }).strict();
export const tagNameBody = z.object({ name: tagName }).strict();
export const tagColorBody = z.object({ color: tagColor.nullable() }).strict();
export const tagParams = z.object({ tagId: uuid });
/** ADR-0091 §2: the tags to add to a ticket and the ones to take away, by id (at most 50 each). Whether a tag is active, and the cap of a ticket, are the API's. */
export const ticketTagsBody = z.object({ add: z.array(uuid).max(50), remove: z.array(uuid).max(50) }).strict();
/** ADR-0091 §3: the WHOLE set of tags a company has in a product (empty clears it). */
export const companyTagsBody = z.object({ tagIds: z.array(uuid).max(50) }).strict();
export const defaultStatusBody = z.object({ statusId: uuid }).strict();
export const customerIdentityBody = z
  .object({
    issuer: z.string().min(1).max(255),
    // One key source (ADR-0023, ADR-0044): the address of a key set or one to five public keys (JWK). Which one, and whether a key is usable, is the API's to say.
    jwksUri: z.string().min(1).max(2048).optional(),
    publicKeys: z.array(z.looseObject({ kid: z.string().min(1).max(64), kty: z.string().min(1).max(8) })).min(1).max(5).optional(),
    algorithms: z.array(z.enum(CUSTOMER_ALGORITHMS)).min(1).max(3).optional(),
    allowedOrigins: z.array(z.string().max(300)).max(20).optional(),
  })
  .strict();

/**
 * Publishing the next version of a product's workflow (docs/04): the COMPLETE graph and the version it was edited from. Shape and bounds of the wire only; whether the statuses are active, the
 * way into SOLVED carries its validator, the REOPEN status is referenced and the teams are the product's is the API's to decide and to explain.
 */
const workflowEdge = z
  .object({
    fromStatusId: uuid,
    toStatusId: uuid,
    conditions: z.object({ minimumRole: z.enum(WORKING_ROLES).nullable().optional(), assigneeOnly: z.boolean().optional(), teamIds: z.array(uuid).max(100).optional() }).strict().optional(),
    validators: z.array(z.enum(['NO_OPEN_ESCALATIONS'])).max(10).optional(),
  })
  .strict();
const workflowGraph = z.array(workflowEdge).min(1).max(1000);
export const publishWorkflowBody = z.object({ basedOnVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), transitions: workflowGraph }).strict();
/** ADR-0144 §5: the draft whose effect on the automation rules is asked before publishing it. */
export const checkWorkflowAutomationsBody = z.object({ transitions: workflowGraph }).strict();
export const versionListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();

/** The companies (docs/04, ADR-0032, ADR-0038): the registry is the platform admins', a contact is linked by the administrator of a product that knows it. */
export const companyBody = z.object({ name: freeText(200) }).strict();
export const companyDomainBody = z.object({ domain: z.string().min(1).max(512) }).strict();
/** The customer is the ticket's (ADR-0041): the body never names a contact, which is personal data. */
export const customerCompanyBody = z.object({ companyId: uuid.nullable(), includeOtherOpenTickets: z.boolean().optional() }).strict();
export const companyParams = z.object({ companyId: uuid });
/** A company and one of its domains in a path: the text is bounded here, what is a domain is the API's to say. */
export const companyDomainParams = z.object({ companyId: uuid, domain: z.string().min(1).max(512) });
/** The suggestions of companies (ADR-0092 §3, §6): a page, with the dismissed ones too when asked; one suggestion is named by its domain, bounded here (what is a domain is the API's). */
export const companySuggestionsQuery = z
  .object({ includeDismissed: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() })
  .strict();
export const companySuggestionParams = z.object({ domain: z.string().min(1).max(512) });

/**
 * The contacts directory (ADR-0057). A list asks with ids and paging only; the text of a search is personal data and travels in the body of a POST, never in an address (docs/04), so `q` in
 * the query of the list is refused. The text is measured as the API counts it (NFC characters of the trimmed text). Which contacts, and whether with their e-mail, is the API's.
 */
const contactFilters = {
  productId: uuid.optional(),
  companyId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(200).optional(),
};
export const contactListQuery = z.object(contactFilters).strict();
export const contactSearchBody = z.object({ q: freeText(100), ...contactFilters, limit: z.number().int().min(1).max(100).optional() }).strict();
export const contactParams = z.object({ contactId: uuid });

/**
 * ADR-0082 §5: a text search of tickets. The text may hold personal data, so it travels in the body of a POST, never in an address, a log or the document title; it is measured as
 * the API counts it (code points of the trimmed NFC text, 3 to 200). The filters are the list's as JSON values: arrays for the ones that take several values (up to the API's 20),
 * booleans for the flags. No `sort` (a search is by relevance) and no exact lookups by number (the inbox's exact path). Which tickets match is the API's.
 */
const codePoints = (text: string): number => [...text].length;
const manyOf = <T extends z.ZodType>(value: T) => z.array(value).min(1).max(20);
export const ticketSearchBody = z
  .object({
    q: z
      .string()
      .max(800)
      .trim()
      .normalize('NFC')
      .refine((text) => codePoints(text) >= 3 && codePoints(text) <= 200),
    productId: uuid.optional(),
    ownerTeamId: manyOf(uuid).optional(),
    statusCategory: manyOf(z.enum(STATUS_CATEGORIES)).optional(),
    statusId: uuid.optional(),
    assignee: manyOf(z.union([z.enum(['me', 'unassigned']), uuid])).optional(),
    priority: manyOf(z.enum(PRIORITIES)).optional(),
    source: manyOf(z.enum(SOURCES)).optional(),
    topicId: manyOf(uuid).optional(),
    topicScope: z.enum(['topic', 'subtree']).optional(),
    tagId: manyOf(uuid).optional(),
    companyTagId: manyOf(uuid).optional(),
    companyId: uuid.optional(),
    contactId: uuid.optional(),
    bulletinId: bulletinFilter.optional(),
    discarded: z.boolean().optional(),
    breached: z.boolean().optional(),
    slaAtRisk: z.boolean().optional(),
    slaAtRiskOnly: z.boolean().optional(),
    createdFrom: z.iso.datetime({ offset: true }).optional(), // ADR-0128 §4
    createdTo: z.iso.datetime({ offset: true }).optional(),
    solvedFrom: z.iso.datetime({ offset: true }).optional(),
    solvedTo: z.iso.datetime({ offset: true }).optional(),
    customField: manyOf(customFieldClause).optional(),
    customFieldColumn: manyOf(uuid).optional(),
    cursor: z.string().min(1).max(200).optional(),
    pageSize: z.number().int().min(1).max(50).optional(),
  })
  .strict();

/** ADR-0082 §2: the engine the organization searches tickets with. Who may choose it, and whether Atlas Search exists here, is the API's to say. */
export const ticketSearchEngineBody = z.object({ engine: z.enum(['text', 'atlas']) }).strict();

/**
 * The administration of the platform (docs/04, ADR-0017): agents and API keys. Shape and bounds of the wire only; who may do it, never on oneself, the last platform admin and a taken identity are
 * the API's. The e-mail is optional (it lets messaging services recognise the person) and is never returned: an agent is shown and chosen by name (ADR-0036).
 */
export const registerAgentBody = z.object({ displayName: z.string().min(1).max(255), email: z.string().min(1).max(255).optional() }).strict();
export const linkIdentityBody = z.object({ provider: z.string().min(1).max(32), subject: z.string().min(1).max(255) }).strict();
/** ADR-0069: the provider an invitation is bound to, by slug (the API decides which are allowed: usable, of the code flow). */
export const issueInvitationBody = z.object({ provider: z.string().min(1).max(32) }).strict();
export const grantRoleBody = z.object({ role: z.enum(PRODUCT_ROLES) }).strict();
/** ADR-0170 §9: the roles of Dojo, granted apart from the ones of Desk. */
export const grantKnowledgeRoleBody = z.object({ role: z.enum(['AUTHOR', 'EDITOR']) }).strict();
export const API_KEY_SCOPES = ['tickets:create', 'tickets:read', 'analytics:read'] as const;
export const createApiKeyBody = z.object({ label: z.string().min(1).max(100), productId: uuid, scopes: z.array(z.enum(API_KEY_SCOPES)).min(1).max(3).refine((scopes) => new Set(scopes).size === scopes.length, { message: 'DUPLICATE_SCOPE' }) }).strict();
export const platformListQuery = z.object({ productId: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();
/** ADR-0170 §9: the same page of agents, by a role of Dojo in the product when asked for (`KNOWLEDGE`). The list of the role Publicador (`BULLETINS`, ADR-0173 §9) has no product; the API refuses the pair. */
export const agentListQuery = platformListQuery.extend({ application: z.enum(['DESK', 'KNOWLEDGE', 'BULLETINS']).optional() }).strict();
export const agentParams = z.object({ id: uuid });
export const agentRoleParams = z.object({ id: uuid, productId: uuid });
export const apiKeyParams = z.object({ id: uuid });

/**
 * The identity providers of the organization (ADR-0046, ADR-0047), the administrator of the organization's. Shape and bounds of the wire only, as the API declares them: which fields a
 * kind admits, the URL rules (https, a public name), discovery, the lockout guard and the master key are the API's to decide and to explain.
 */
export const PROVIDER_KINDS = ['BRIDGE', 'OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE'] as const;
export const CLIENT_AUTH_METHODS = ['client_secret_basic', 'client_secret_post', 'private_key_jwt'] as const;
const providerUrl = z.string().min(1).max(2048);
const providerDomains = z.array(z.string().min(1).max(253)).max(20);
const providerFields = {
  displayName: z.string().min(1).max(100),
  issuer: providerUrl.optional(),
  jwksUri: providerUrl.optional(),
  ssoUrl: providerUrl.optional(),
  clientId: z.string().min(1).max(255).optional(),
  /** Write-only: it goes to the API and is never read back. */
  clientSecret: z.string().min(1).max(1024).optional(),
  clientAuthMethod: z.enum(CLIENT_AUTH_METHODS).optional(),
  redirectUris: z.array(providerUrl).min(1).max(10).optional(),
  allowedDomains: providerDomains.optional(),
  jit: z.object({ enabled: z.boolean(), allowedDomains: providerDomains }).strict().optional(),
};
export const createIdentityProviderBody = z.object({ kind: z.enum(PROVIDER_KINDS), slug: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/), ...providerFields }).strict();
export const updateIdentityProviderBody = z.object(providerFields).strict();
export const identityProviderParams = z.object({ id: uuid });
/** A client key by its `kid` (base64url, ADR-0046 §3): it is also the name of the certificate file the panel hands over. */
export const clientKeyParams = z.object({ id: uuid, kid: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) });

/** ADR-0048 §3: a support mailbox. The address is normalized and judged by the API; the panel only bounds it. */
const mailboxAddress = z.string().trim().min(3).max(254);
/** ACTIVE, or READ_ONLY: a shadow pilot next to another help desk, nothing is sent to customers (decision of 2026-10-12). */
const mailboxMode = z.enum(['ACTIVE', 'READ_ONLY']);
export const mailboxParams = z.object({ id: uuid });
export const registerMailboxBody = z
  .object({ address: mailboxAddress, aliases: z.array(mailboxAddress).max(10).optional(), productId: uuid.nullable(), plusAddressing: z.boolean().optional(), mode: mailboxMode.optional() })
  .strict();
export const updateMailboxBody = z.object({ aliases: z.array(mailboxAddress).max(10), plusAddressing: z.boolean(), mode: mailboxMode.optional() }).strict();
/** What Google sent back to the callback page of the panel: passed on to the API, which consumes the attempt. Never logged. */
export const completeMailboxConnectionBody = z.object({ state: z.string().min(1).max(512), code: z.string().min(1).max(2048) }).strict();

export const teamParams = z.object({ teamId: uuid });
export const teamMemberParams = z.object({ teamId: uuid, agentId: uuid });
export const statusParams = z.object({ productId: uuid, statusId: uuid });
export const topicParams = z.object({ topicId: uuid });

export const ticketParams = z.object({ id: uuid });

/** `GET /api/tickets/:id/activity` (ADR-0067 §7): a page of the ticket's history, only a limit and the `nextCursor` of the previous page. */
export const ticketActivityQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();
/** A file of a message (ADR-0049): the ticket and the attachment. */
export const attachmentParams = z.object({ id: uuid, attachmentId: uuid });
/** `inline` asks for the preview of a raster image; the API decides whether the file is one. */
export const attachmentQuery = z.object({ disposition: z.enum(['attachment', 'inline']).optional() }).strict();
/** The BFF refuses an upload far over the per-file limit (10 MiB, plus room for the multipart envelope) before reading it; the API enforces the real limit. */
export const MAX_UPLOAD_REQUEST_BYTES = 11 * 1024 * 1024;
export const splitParams = z.object({ id: uuid, messageId: uuid });
export const replyParams = splitParams;
export const productParams = z.object({ productId: uuid });
/** ADR-0116: a product group of the organization, and one product of it. Whether the group and the product exist, and who may change them, are the API's. */
export const productGroupParams = z.object({ groupId: uuid });
export const productGroupMemberParams = z.object({ groupId: uuid, productId: uuid });
export const productGroupMemberBody = z.object({ productId: uuid }).strict();
/** ADR-0116 §6: an alias of a group, its label (the topic's name when left out), and the whole order of the group's aliases. */
export const productGroupAliasParams = z.object({ groupId: uuid, aliasId: uuid });
export const productGroupAliasBody = z.object({ productId: uuid, topicId: uuid, label: configName.optional() }).strict();
export const productGroupAliasLabelBody = z.object({ label: configName }).strict();
export const productGroupAliasOrderBody = z.object({ aliasIds: z.array(uuid).max(50) }).strict();
/** ADR-0107 §15: one colour of a theme of the widget, `#rrggbb` in either case (the API stores it in lower case). */
const widgetColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const colorRoles = { accent: widgetColor, accentInk: widgetColor, ink: widgetColor, surface: widgetColor, edge: widgetColor, headerBackground: widgetColor, headerInk: widgetColor };
const widgetColors = z.object(colorRoles).partial().strict();
/** ADR-0182 §1: only a brand has the highlight, which only the portal of the academy uses. */
const brandColors = z.object({ ...colorRoles, highlight: widgetColor }).partial().strict();
const brandShape = { colors: z.object({ light: widgetColors, dark: widgetColors }).partial().strict(), radius: z.number().int().min(0).max(24) };
/** ADR-0163 §1: the brand of a product or of the organization: colours, radius and the category of Tasu (ADR-0185 §1); its logos have their own routes, and what belongs to a surface is refused. */
export const brandBody = z
  .object({ ...brandShape, colors: z.object({ light: brandColors, dark: brandColors }).partial().strict(), tasuCategory: z.enum(TasuCategory) })
  .partial()
  .strict();
/**
 * ADR-0107 §17, §22: one level's own widget options, as the API takes them for a product or the organization; an option left out inherits (a product's from the
 * organization, the organization's from the Tasuke defaults; `null` is not "inherit": refused).
 * No `logo`: the logos change only through their own routes. The contrast of the colours is the API's to measure, as warnings that never refuse (ADR-0119).
 */
export const widgetAppearanceBody = z
  .object({
    ...brandShape,
    font: z.enum(['brand', 'host']),
    variant: z.enum(['case', 'chat']),
    tasu: z.boolean(),
    seal: z.boolean(),
    theme: z.enum(['light', 'dark', 'auto']),
  })
  .partial()
  .strict();
const publicPageTitle = z.string().trim().min(1).max(120);
const publicPageText = z.string().trim().min(1).max(300);
const publicPageTexts = z.object({ surveyQuestion: publicPageTitle, surveyThanks: publicPageText, formTitle: publicPageTitle, formIntro: publicPageText, footer: publicPageText }).partial().strict();
/** ADR-0163 §5: one level's own options of the public pages, plain texts in each language included; an option or a text left out inherits, and the logos have their own routes. */
export const publicPagesBody = z
  .object({
    ...brandShape,
    theme: z.enum(['light', 'dark', 'auto']),
    header: z.enum(['band', 'logo', 'name']),
    background: z.enum(['tint', 'surface', 'brand']),
    rating: z.enum(['faces', 'numbers']),
    texts: z.object({ es: publicPageTexts, en: publicPageTexts }).partial().strict(),
  })
  .partial()
  .strict();
/** ADR-0107 §21: the logo of one theme of a product's widget. */
export const widgetLogoParams = z.object({ productId: uuid, theme: z.enum(['light', 'dark']) });
/** ADR-0107 §21, §22: the logo of one theme of the organization's widget, which every product inherits. */
export const organizationWidgetLogoParams = z.object({ theme: z.enum(['light', 'dark']) });
/** The largest logo file the API keeps (ADR-0107 §21): a part over it is refused before it is passed on. */
export const MAX_WIDGET_LOGO_BYTES = 256 * 1024;
/** ADR-0087 §5: one of the signature's own files, by its product. */
export const signatureFileParams = z.object({ productId: uuid, attachmentId: uuid });
/** `GET /api/products/:productId/satisfaction-survey/metrics`: the period of the CSAT report, two ISO instants (`to` excluded); whether `from` comes first is the API's to judge. */
export const satisfactionSurveyMetricsQuery = z.object({ from: z.iso.datetime(), to: z.iso.datetime() }).strict();
/** ADR-0116 §15: the CSAT report, its breakdown and the time in status report also keep only the tickets that entered through a group, or with an alias. Ids; the API judges them. */
const reportEntryFilters = { groupId: uuid.optional(), aliasId: uuid.optional() };
export const entryFilteredReportQuery = z.object({ from: z.iso.datetime(), to: z.iso.datetime(), ...reportEntryFilters }).strict();

/** `PUT /v1/products/{productId}/time-in-status-report` (ADR-0114 decision 12): the least role that sees the time in status report. STRICT; the API decides who may set it. */
export const timeInStatusReportBody = z.object({ minimumRole: z.enum(WORKING_ROLES) }).strict();
/** `GET /api/products/:productId/satisfaction-survey/metrics/breakdown`: the same period and the dimension to break it down by; who may ask for which is the API's to judge. */
export const satisfactionSurveyBreakdownQuery = z.object({ from: z.iso.datetime(), to: z.iso.datetime(), dimension: z.enum(['assignee', 'ownerTeam', 'topic', 'channel']), ...reportEntryFilters }).strict();
export const workflowParams = z.object({ productId: uuid, number: z.string().regex(/^[1-9][0-9]{0,15}$/).refine((value) => Number.isSafeInteger(Number(value))) });

/** A quick reply of a configuration page (ADR-0080): its id, and one of its own files. */
export const cannedResponseParams = z.object({ id: uuid });
export const cannedResponseFileParams = z.object({ id: uuid, attachmentId: uuid });
const cannedResponseScope = z.enum(['PRODUCT', 'TEAM', 'PERSONAL']);
const cannedResponseUsage = z.enum(['ANY', 'INTERNAL_ONLY']);
// Coarse bounds, the API's on the wire: the API counts characters (80 for a title, 30 for a shortcut, 10,000 for the markdown of a text, ADR-0087 A3) and names the field it refuses.
const cannedResponseTitle = z.string().max(400);
const cannedResponseShortcut = z.string().max(100).nullable();
const cannedResponseTopics = z.array(uuid).max(20);
const cannedResponseText = z.string().max(20_000);
/** `GET /api/canned-responses/managed`: the replies of ONE owner (a product, a team or the agent), archived ones only with `includeArchived=true`. */
export const cannedResponseManagedQuery = z.object({ productId: uuid, scope: cannedResponseScope, teamId: uuid.optional(), includeArchived: z.enum(['true', 'false']).optional() }).strict();
/** `POST /api/canned-responses`: a new quick reply; who may create in that scope is the API's to judge. */
export const createCannedResponseBody = z
  .object({ productId: uuid, scope: cannedResponseScope, teamId: uuid.optional(), usage: cannedResponseUsage, title: cannedResponseTitle, shortcut: cannedResponseShortcut.optional(), topicIds: cannedResponseTopics.optional(), text: cannedResponseText })
  .strict();
/** `PATCH /api/canned-responses/:id`: only the fields given change; `shortcut: null` clears it. */
export const updateCannedResponseBody = z
  .object({ usage: cannedResponseUsage.optional(), title: cannedResponseTitle.optional(), shortcut: cannedResponseShortcut.optional(), topicIds: cannedResponseTopics.optional(), text: cannedResponseText.optional() })
  .strict();

// The articles of Dojo (ADR-0170 §1). Coarse bounds, the API's on the wire: the API counts characters and names the field it refuses.
export const knowledgeProductParams = z.object({ productId: uuid });
/** ADR-0170 §4: the period of the indicators, as in the other reports; whether `from` comes first is the API's to judge. */
export const articleIndicatorsQuery = z.object({ from: z.iso.datetime(), to: z.iso.datetime() }).strict();
/** ADR-0170 §4: how many tickets of a product each topic has among those created in a period. */
export const ticketTopicCountsQuery = z.object({ productId: uuid, createdFrom: z.iso.datetime(), createdTo: z.iso.datetime() }).strict();
/** ADR-0170 §4: what the administrator of a product decides of its academy. */
export const knowledgeSettingsBody = z
  .object({
    suggestsArticles: z.boolean().optional(),
    academyName: z.string().max(320).nullable().optional(),
    academyUrl: z.string().max(2000).nullable().optional(),
    sharesCertificates: z.boolean().optional(),
    showsCompanyProgress: z.boolean().optional(),
    /** ADR-0170 §7: the whole design; the lengths are coarse, the API counts characters. */
    certificate: z
      .object({
        header: z.enum(['band', 'logo', 'name']),
        frame: z.enum(['classic', 'plain', 'none']),
        medal: z.boolean(),
        title: z.object({ es: z.string().max(160), en: z.string().max(160) }).strict(),
        signature: z.object({ name: z.string().max(320), role: z.string().max(320) }).strict().nullable(),
      })
      .strict()
      .optional(),
  })
  .strict();
/** ADR-0176 §3: what is written of the portal of an academy; the lengths are coarse, the API counts characters. Only that of a group is named here. */
const portalText = (max: number) => z.object({ es: z.string().max(4 * max), en: z.string().max(4 * max) }).strict();
const portalShown = {
  accountName: z.string().max(160).nullable().optional(),
  welcome: z.object({ title: portalText(100), text: portalText(500) }).strict().optional(),
  links: z.array(z.object({ label: portalText(40), url: z.string().max(2000) }).strict()).max(3).optional(),
  headerColor: widgetColor.nullable().optional(),
};
const portalName = { name: z.string().max(320).nullable().optional() };
export const academyPortalBody = z
  .object({ ...portalShown, on: z.boolean().optional(), domain: z.string().max(253).nullable().optional(), signInUrl: z.string().max(2000).nullable().optional(), language: z.enum(['es', 'en', 'browser']).optional() })
  .strict();
export const groupAcademyPortalBody = academyPortalBody.extend(portalName);
export const academyPortalPreviewBody = z.object({ ...portalShown, locale: z.enum(['es', 'en']) }).strict();
export const groupAcademyPortalPreviewBody = academyPortalPreviewBody.extend(portalName);
/** ADR-0170 §4: what an agent looks for to link in a reply, and the topic of the ticket. */
export const articleLinksBody = z.object({ q: z.string().max(200), topicId: uuid.nullable() }).strict();
export const productReaderParams = z.object({ productId: uuid, contactId: uuid });
export const articleParams = z.object({ id: uuid });
export const articleImageParams = z.object({ productId: uuid, imageId: uuid });
export const articleVideoParams = z.object({ productId: uuid, videoId: uuid });
const articleVideoQuality = z.enum(['1080p', '720p', '480p']);
/** ADR-0170 §1: how long a video lasts, in seconds, and what each of its versions measures and weighs; the API judges them. `pictureOf`: the one it has the picture of, with another sound (ADR-0179 §6). */
export const startArticleVideoBody = z
  .object({ pictureOf: uuid.optional(), duration: z.number().int().min(1), versions: z.array(z.object({ quality: articleVideoQuality, width: z.number().int().min(1), height: z.number().int().min(1), size: z.number().int().min(1) }).strict()).min(1).max(3) })
  .strict();
export const uploadArticleVideoBody = z.object({ quality: articleVideoQuality }).strict();
export const articleCaptionsParams = articleVideoParams.extend({ captionsId: uuid });
/** ADR-0179 §5: what the subtitles of a video say, and when, in milliseconds. As wide as the request of the API, which judges them. */
export const addArticleCaptionsBody = z.object({ cues: z.array(z.object({ start: z.number().int(), end: z.number().int(), text: z.string().max(2000) }).strict()).max(4800) }).strict();
/** ADR-0179 §7: the language spoken in the video. */
export const generateArticleCaptionsBody = z.object({ language: z.enum(['es', 'en']) }).strict();
/** One image of an article as it is uploaded: the API stores a lighter copy. */
export const MAX_ARTICLE_IMAGE_BYTES = 5 * 1024 * 1024;
export const articleVersionParams = z.object({ id: uuid, number: z.coerce.number().int().min(1) });
export const articleListQuery = z.object({ productId: uuid }).strict();
/** ADR-0179 §1, §5: the video over the text and its cover, and the subtitles it has in that language; a page from before it says nothing of it, and the API keeps what there was. */
const articleVideoChoice = z.object({ id: uuid, coverId: uuid.nullable() }).strict().nullable().optional();
/** ADR-0189: the screen it explains, in the same way. */
const articleScreen = z.object({ name: z.string().max(160), url: z.string().max(2000) }).strict().nullable().optional();
const articleContent = z.object({ title: z.string().max(480), summary: z.string().max(1200), text: z.string().max(100_000), topicIds: z.array(uuid).max(20), language: z.enum(['es', 'en']), video: articleVideoChoice, captions: uuid.nullable().optional(), screen: articleScreen });
export const createArticleBody = articleContent.extend({ productId: uuid }).strict();
/** `expectedVersion` is the version the agent read: the API refuses to write over a later one. */
export const changeArticleBody = z.object({ expectedVersion: z.number().int().min(1) }).strict();
export const saveArticleDraftBody = articleContent.extend(changeArticleBody.shape).strict();
/** ADR-0170 §5: `changeMatters` tells whoever had completed the article that it changed since. */
export const publishArticleBody = changeArticleBody.extend({ changeMatters: z.boolean().optional() }).strict();
// ADR-0172 §4: one language of an article; `original` is the publication of the original that was on screen.
export const articleTranslationParams = articleParams.extend({ language: z.enum(['es', 'en']) });
export const articleEditingQuery = z.object({ language: z.enum(['es', 'en']).optional() }).strict();
export const saveArticleTranslationBody = articleContent.pick({ title: true, summary: true, text: true, captions: true, screen: true }).extend({ audio: uuid.nullable().optional(), ...changeArticleBody.shape }).strict();
export const confirmArticleTranslationBody = changeArticleBody.extend({ original: z.number().int().min(1) }).strict();
export const publishArticleTranslationBody = confirmArticleTranslationBody.extend({ changeMatters: z.boolean().optional() }).strict();
/** ADR-0170 §9: who completed an article or a course, page by page. */
export const completerListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();
export const changeArticleReviewBody = changeArticleBody.extend({ ownerId: uuid, reviewOn: z.iso.date().nullable() }).strict();

// The courses of Dojo (ADR-0170 §5), in the same coarse bounds as the articles.
export const courseParams = z.object({ id: uuid });
export const courseListQuery = z.object({ productId: uuid }).strict();
// ADR-0177 §2: no section, or all the articles split among them.
const courseSection = z.object({ title: z.string().max(480), translations: z.array(z.object({ language: z.enum(['es', 'en']), title: z.string().max(480) }).strict()).max(2), articleIds: z.array(uuid).max(50) }).strict();
const wayTranslation = z.object({ language: z.enum(['es', 'en']), title: z.string().max(480), description: z.string().max(1200) }).strict();
// ADR-0178 §2: who it is for. A path does not say it.
const courseAudience = z.string().max(480).optional();
/** ADR-0182 §2, ADR-0184: a drawing of the gallery in one of its two variants, or an image that was uploaded. */
const courseImage = z.discriminatedUnion('kind', [z.object({ kind: z.literal('DRAWING'), drawing: z.enum(CourseDrawing), variant: z.enum(CourseDrawingVariant).optional() }).strict(), z.object({ kind: z.literal('UPLOADED'), imageId: uuid }).strict()]);
const courseContent = z.object({ sections: z.array(courseSection).max(20).optional(), title: z.string().max(480), description: z.string().max(1200), audience: courseAudience, articleIds: z.array(uuid).max(50), certificate: z.boolean(), image: courseImage.nullable().optional(), language: z.enum(['es', 'en']).optional(), translations: z.array(wayTranslation.extend({ audience: courseAudience }).strict()).max(2).optional() });
export const createCourseBody = courseContent.extend({ productId: uuid }).strict();
export const saveCourseBody = courseContent.extend(changeArticleBody.shape).strict();
/** Publishes, archives or restores it, at the version the agent read. */
export const changeCourseBody = changeArticleBody;

// The paths of courses (ADR-0177 §3).
export const learningPathParams = courseParams;
export const learningPathListQuery = courseListQuery;
const learningPathContent = courseContent.pick({ title: true, description: true, certificate: true, language: true }).extend({ translations: z.array(wayTranslation).max(2).optional(), courseIds: z.array(uuid).max(20) });
export const createLearningPathBody = learningPathContent.extend({ productId: uuid }).strict();
export const saveLearningPathBody = learningPathContent.extend(changeArticleBody.shape).strict();

/** The exam of an article or of a course (ADR-0170 §6). Its bounds are coarse and its numbers any whole one: the API says which question is wrong and why. `expectedVersion` is 0 while nobody wrote it. */
export const examParams = z.object({ kind: z.enum(['article', 'course']), id: uuid });
const examQuestion = z
  .object({
    id: uuid,
    kind: z.enum(['ONE', 'SEVERAL', 'TRUE_FALSE']),
    text: z.string().max(1200),
    options: z.array(z.object({ id: uuid, text: z.string().max(800), right: z.boolean() }).strict()).max(6),
    answer: z.boolean().nullable(),
    reviewArticleId: uuid.nullable(),
    // ADR-0172 §6: what it says in other languages.
    translations: z.array(z.object({ language: z.enum(['es', 'en']), text: z.string().max(1200), options: z.array(z.object({ id: uuid, text: z.string().max(800) }).strict()).max(6), confirmed: z.boolean().optional() }).strict()).max(2).optional(),
  })
  .strict();
export const saveExamBody = z
  .object({
    expectedVersion: z.number().int().min(0),
    enabled: z.boolean(),
    passMark: z.number().int(),
    attemptsPerDay: z.number().int(),
    shuffled: z.boolean(),
    certificate: z.boolean(),
    questions: z.array(examQuestion).max(40),
  })
  .strict();

/** ADR-0170 §7: annulling the certificate of somebody, with its reason. */
export const certificateParams = z.object({ id: uuid });
export const annulCertificateBody = z.object({ reason: z.string().max(1200) }).strict();

const cannedResponseComposer = z.enum(['CUSTOMER_REPLY', 'INTERNAL_NOTE', 'ESCALATION_NOTE']);
/** `GET /api/canned-responses`: the replies a composer's picker offers (ADR-0080 §6); which of `ticketId` / `escalationId` goes with which composer is the API's to judge. */
export const cannedResponseOfferedQuery = z
  .object({ composer: cannedResponseComposer, ticketId: uuid.optional(), escalationId: uuid.optional(), q: z.string().max(200).optional(), scope: cannedResponseScope.optional(), teamId: uuid.optional() })
  .strict();
/** `POST /api/canned-responses/:id/render`: the composer and the ticket or escalation the text is for (ADR-0080 §5). */
export const renderCannedResponseBody = z.object({ composer: cannedResponseComposer, ticketId: uuid.optional(), escalationId: uuid.optional() }).strict();

/** A 422 that points at the fields (JSON pointers) and never repeats what was sent: a request can carry personal data. A strict object names its unknown fields in one issue; each gets its own pointer. */
export function validationProblem(error: ZodError): { readonly statusCode: 422; readonly data: { readonly code: 'VALIDATION_FAILED'; readonly errors: ReadonlyArray<{ readonly pointer: string; readonly detail: string }> } } {
  const pointer = (path: readonly PropertyKey[]): string => `/${path.map(String).join('/')}`;
  const errors = error.issues.flatMap((issue) =>
    issue.code === 'unrecognized_keys' ? issue.keys.map((key) => ({ pointer: pointer([...issue.path, key]), detail: 'Unknown field' })) : [{ pointer: pointer(issue.path), detail: 'Invalid value' }],
  );
  return { statusCode: 422, data: { code: 'VALIDATION_FAILED', errors } };
}

/** `POST /api/installation/first-steps/just-in-time`: the provider in which to turn JIT on for the administrator's own e-mail domain (SP-13d). */
export const enableJustInTimeBody = z.object({ providerId: uuid }).strict();

/** `PUT /api/installation/gmail-client`: the Gmail OAuth client to save (ADR-0052 §5); the secret is passed on and never answered back. */
export const configureGmailClientBody = z.object({ clientId: z.string().min(1).max(255), clientSecret: z.string().min(1).max(1024) }).strict();

/** SP-17: a page of the agent's notices (only a limit and a cursor), and one notice by id. */
export const notificationListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();
export const notificationParams = z.object({ id: uuid });

/** `PUT /api/installation/slack`: the two tokens of the Slack app (ADR-0054 §3); passed on, sealed by the API and never answered back. */
export const connectSlackAppBody = z.object({ botToken: z.string().min(1).max(255), appToken: z.string().min(1).max(255) }).strict();

/** `PUT` of a Slack channel (a product's, a team's or the triage one): the id the picker gave, or `null` to stop posting there (docs/06). */
export const chooseSlackChannelBody = z.object({ channelId: z.string().min(1).max(40).nullable() }).strict();

/**
 * The escalations (ADR-0055). Shape and bounds of the wire only, as the API declares them: who may act on an escalation, in which state and towards which team is the API's to decide
 * (golden rule 9). The texts are measured as the API counts them (NFC characters of the trimmed text).
 */
export const ESCALATION_STATES = ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED'] as const;
export const escalationParams = z.object({ id: uuid });
export const escalateBody = z.object({ teamId: uuid, reason: freeText(1000), summary: freeText(5000) }).strict();
/** ADR-0129 §6: the states a queue may be limited to: one of the five, or the group `open` or `closed`; left out, every state. */
const QUEUE_STATE_FILTER = [...ESCALATION_STATES, 'open', 'closed'] as const;
const queueTeamOrProduct = (query: { readonly teamId?: string | undefined; readonly productId?: string | undefined }): boolean => query.teamId !== undefined || query.productId !== undefined;
/** ADR-0161 §8: «Vencidas» and «En riesgo», for the lists and their counts, with the names of the tickets' filters. */
const escalationSlaFilters = { breached: z.literal('true').optional(), slaAtRiskOnly: z.literal('true').optional() };
/** ADR-0161 §9: the order by a column, for the lists only. The API says which go together. */
const escalationOrder = { sort: z.enum(['priority', 'subject', 'due', 'state', 'team', 'assignee', 'opened']).optional(), direction: z.enum(['asc', 'desc']).optional() };
/** ADR-0134 §1: «Asignada a: Mí», the only value of `assignee`. */
const queueFilters = { teamId: uuid.optional(), productId: uuid.optional(), state: z.enum(QUEUE_STATE_FILTER).optional(), assignee: z.enum(['me']).optional(), ...escalationSlaFilters };
/** `GET /api/escalations`: the queue of one team, or of every team the agent reads in a product (`productId`, required without a team); without a state, every state. */
export const escalationQueueQuery = z
  .object({ ...queueFilters, ...escalationOrder, limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() })
  .strict()
  .refine(queueTeamOrProduct, { path: ['productId'] });
/** ADR-0129 §6: the states to count, as names separated by commas (at most five), like the statuses of the board's counts. */
const ESCALATION_STATE_LIST = /^(PENDING|IN_PROGRESS|AWAITING_INFORMATION|RESOLVED|RETURNED)(,(PENDING|IN_PROGRESS|AWAITING_INFORMATION|RESOLVED|RETURNED)){0,4}$/;
/** `GET /api/escalations/state-counts`: the filters of the queue without its page, and the states to count. */
export const escalationStateCountsQuery = z
  .object({ ...queueFilters, states: z.string().regex(ESCALATION_STATE_LIST).optional() })
  .strict()
  .refine(queueTeamOrProduct, { path: ['productId'] });
/** ADR-0056 §5, ADR-0062 §3, ADR-0129 §6: «Mis derivaciones», the view (every ticket of the agent's help desk teams by default), a state for any view (every state by default) and a page. */
const myQueueFilters = { scope: z.enum(['all', 'assigned', 'opened']).optional(), state: z.enum(['all', ...QUEUE_STATE_FILTER]).optional(), ...escalationSlaFilters };
export const myEscalationsQuery = z
  .object({ ...myQueueFilters, ...escalationOrder, limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() })
  .strict();
/** `GET /api/me/escalations/state-counts`: the filters of «Mis derivaciones» without its page, and the states to count. */
export const myEscalationStateCountsQuery = z.object({ ...myQueueFilters, states: z.string().regex(ESCALATION_STATE_LIST).optional() }).strict();
export const escalationQuestionBody = z.object({ question: freeText(5000) }).strict();
export const escalationAnswerBody = z.object({ answer: freeText(5000) }).strict();
export const escalationResolutionBody = z.object({ resolution: freeText(5000) }).strict();
export const escalationReturnBody = z.object({ reason: freeText(1000) }).strict();
export const escalationRedirectBody = z.object({ teamId: uuid, reason: freeText(1000) }).strict();
export const escalationNoteBody = z.object({ body: freeText(5000) }).strict();
/** ADR-0066 §6: the ticket to link to an escalation, and the escalation and ticket of an unlink. */
export const escalationLinkBody = z.object({ ticketId: uuid }).strict();
export const escalationTicketParams = z.object({ id: uuid, ticketId: uuid });
/** ADR-0076 §1: relating a ticket names the other one by id; the API decides which tickets take a relation. */
export const relatedTicketBody = z.object({ relatedTicketId: uuid }).strict();
export const relatedTicketParams = z.object({ id: uuid, relatedId: uuid });
/**
 * ADR-0110: whether a product receives internal requests (§1), a request opened from a ticket (§2: the product, a subject, a description and maybe one of its topics) and the
 * interlocutor's message to the other product (§5). Shape only: which products take requests, which topics are active and who is the interlocutor are the API's to decide.
 */
export const internalRequestSettingsBody = z.object({ receivesInternalRequests: z.boolean() }).strict();
/** ADR-0104 §7, ADR-0157 §1: the five MCP content switches of a product, all of them. Who may change them is the API's to say. */
export const productMcpContentBody = z.object({ conversation: z.boolean(), internalNotes: z.boolean(), escalationDialogue: z.boolean(), ticketData: z.boolean(), attachments: z.boolean() }).strict();
/** ADR-0104 §7: whether a PRODUCT_ADMIN may turn the MCP content of their own products on and off. */
export const mcpContentDelegationBody = z.object({ productAdminsMayConfigure: z.boolean() }).strict();
/**
 * ADR-0153 §5, ADR-0156 §8: the MCP actions of a product, all of them: `reply` and the four groups of ADR-0156 (each optional, as the API takes them: left out, off). Actions
 * are not content kinds: they have their own body. Who may change them is the API's to say.
 */
export const productMcpActionsBody = z
  .object({ reply: z.boolean(), editTicket: z.boolean().optional(), internalNote: z.boolean().optional(), escalate: z.boolean().optional(), linearIssue: z.boolean().optional() })
  .strict();
/** ADR-0153 §5: whether a PRODUCT_ADMIN may turn the MCP actions of their own products on and off, apart from the delegation of the content. */
export const mcpActionsDelegationBody = z.object({ productAdminsMayConfigure: z.boolean() }).strict();
/** ADR-0153 §7: the replies per agent per hour, a whole number from 1 to 100 (the contract's range, which the API checks again). */
export const mcpReplyLimitBody = z.object({ perHour: z.number().int().min(MIN_REPLY_LIMIT_PER_HOUR).max(MAX_REPLY_LIMIT_PER_HOUR) }).strict();
/** ADR-0156 §10: the modifications per agent per hour, a whole number from 1 to 500 (the contract's range, which the API checks again). */
export const mcpActionLimitBody = z.object({ perHour: z.number().int().min(MIN_ACTION_LIMIT_PER_HOUR).max(MAX_ACTION_LIMIT_PER_HOUR) }).strict();
export const openInternalRequestBody = z.object({ targetProductId: uuid, subject: freeText(200), description: freeText(20_000), topicId: uuid.optional(), noteIds: z.array(uuid).max(50).optional() }).strict();
export const internalRequestReplyBody = z.object({ body: freeText(20_000) }).strict();
export const dependencyParams = z.object({ id: uuid, dependentId: uuid });
/** ADR-0110 §5: a file of the conversation of a request, by the origin ticket, the dependent ticket and the attachment. */
export const dependencyAttachmentParams = dependencyParams.extend({ attachmentId: uuid });
/**
 * ADR-0076 §7: a common reply names its group (a ticket and its related tickets, the tickets of an escalation, or those of a ticket's product linked to its bulletin: ADR-0173 §5), the
 * tickets chosen (200 at most), the text and the files uploaded to the origin ticket; with a file the text may be empty, without one it may not. The API decides who may send it and which
 * tickets take it; it is always public (golden rule 2).
 */
export const commonReplyBody = z
  .object({
    group: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('RELATED'), ticketId: uuid }).strict(),
      z.object({ kind: z.literal('ESCALATION'), escalationId: uuid }).strict(),
      z.object({ kind: z.literal('BULLETIN'), bulletinId: uuid, ticketId: uuid }).strict(),
    ]),
    ticketIds: z.array(uuid).min(1).max(200),
    /** ADR-0087 §3: markdown of the subset, written in the panel's editor; the API checks it and its references. */
    body: z.string().max(MAX_MARKDOWN_MESSAGE_BODY),
    attachmentIds: z.array(uuid).max(100).optional(),
  })
  .strict()
  .refine((value) => value.body.trim() !== '' || (value.attachmentIds?.length ?? 0) > 0, { path: ['body'] });
export const commonReplyParams = z.object({ id: uuid });
/**
 * ADR-0084 §8: a bulk action names the selected tickets (1 to 100) and ONE action of the union, each with the value of its single change. Shape only: repeated tickets, a main ticket
 * outside the selection, tickets of several products and what each ticket allows are the API's to say (golden rule 9).
 */
export const ticketBulkActionBody = z
  .object({
    ticketIds: z.array(uuid).min(1).max(100),
    action: z.discriminatedUnion('type', [
      z.object({ type: z.literal('ASSIGN'), agentId: uuid.nullable() }).strict(),
      z.object({ type: z.literal('SET_PRIORITY'), priority: z.enum(PRIORITIES) }).strict(),
      z.object({ type: z.literal('SET_TOPIC'), topicId: uuid }).strict(),
      z.object({ type: z.literal('SET_STATUS_CATEGORY'), category: z.enum(STATUS_CATEGORIES) }).strict(),
      z.object({ type: z.literal('RELATE'), mainTicketId: uuid }).strict(),
      z.object({ type: z.literal('DISCARD'), reason: z.enum(DISCARD_REASONS) }).strict(),
      z.object({ type: z.literal('RESTORE') }).strict(),
      z.object({ type: z.literal('LINK_BULLETIN'), bulletinId: uuid }).strict(),
    ]),
  })
  .strict();

/**
 * ADR-0079, «Importar desde Zendesk»: the shape of what the panel sends, with the bounds of the API's contract. Who may import (TENANT_ADMIN), whether Zendesk accepts the
 * credentials and whether Tasuke accepts the mapping are the API's decisions. The API token is passed on once and never answered back.
 */
export const connectZendeskBody = z
  .object({ subdomain: z.string().trim().min(1).max(63), email: z.string().trim().min(3).max(254), apiToken: z.string().min(1).max(512), requestsPerMinute: z.number().int().min(1).max(2500).optional() })
  .strict();
const zendeskId = z.string().regex(/^\d{1,20}$/);
/** A section of the mapping keyed by Zendesk ids; a thousand entries is far beyond any account and keeps a pasted file bounded. */
const zendeskSection = <T extends z.ZodType>(value: T) => z.record(zendeskId, value).refine((section) => Object.keys(section).length <= 1000);
export const ZENDESK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
/** The mapping, in the exact format of the `import zendesk` command's file (ADR-0079 §3): brand → product and mailbox, group → team, custom status → status, priorities. */
export const zendeskMappingBody = z
  .object({
    brands: zendeskSection(z.object({ productId: uuid, mailboxAddress: z.string().trim().min(3).max(254) }).strict()),
    groups: zendeskSection(uuid).optional(),
    customStatuses: zendeskSection(uuid).optional(),
    priorities: z.partialRecord(z.enum(ZENDESK_PRIORITIES), z.enum(PRIORITIES)).optional(),
  })
  .strict();
export const saveZendeskSetupBody = z.object({ mapping: zendeskMappingBody }).strict();
/** The largest mapping file the panel passes on; the command's files are a few kilobytes. */
export const MAX_ZENDESK_MAPPING_BYTES = 256 * 1024;
export const startZendeskRunBody = z.object({ dryRun: z.boolean(), includeClosed: z.boolean().optional(), createdSince: z.iso.datetime({ offset: true }).optional() }).strict();
export const zendeskRunParams = z.object({ id: uuid });
const page = { limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() };
export const zendeskRunListQuery = z.object(page).strict();
export const ZENDESK_ITEM_OUTCOMES = ['pending', 'imported', 'updated', 'skipped', 'rejected', 'left_out', 'failed', 'would_import', 'would_update'] as const;
export const zendeskItemListQuery = z
  .object({ ...page, outcome: z.enum(ZENDESK_ITEM_OUTCOMES).optional(), reason: z.string().max(64).regex(/^[a-z][a-z0-9_]*$/).optional() })
  .strict();
export const zendeskReportQuery = z.object({ format: z.enum(['json', 'csv']).optional() }).strict();

/** `GET /api/ticket-move-targets` (ADR-0116 §13): the group a ticket entered through, so only the products of that group come back. STRICT. */
export const ticketMoveTargetsQuery = z.object({ groupId: uuid.optional() }).strict();
