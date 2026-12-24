import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
/** A topic name as the domain keeps it: trimmed, in one Unicode form (so 100 characters are 100 however the accents were typed). `apps/api/test/topics-contract-limits.spec.ts` ties the limit to the domain's. */
const topicName = z.string().trim().normalize('NFC').min(1).max(100);

/** ADR-0042: a topic tree has at most three levels (two recommended). `apps/api/test/topics-contract-limits.spec.ts` ties it to the domain's `MAX_TOPIC_DEPTH`. */
export const MAX_TOPIC_DEPTH = 3;

/**
 * What an agent with a role in the product reads of a topic (ADR-0038, ADR-0042): its name, its parent (`null` for a root), its level in the tree (1 for a root) and whether it
 * was archived (a topic in use is archived, never deleted). A response schema is an allowlist: bookkeeping never leaves.
 */
export const topicSchema = z
  .object({ id, productId: id, parentTopicId: id.nullable(), depth: z.int().min(1).max(MAX_TOPIC_DEPTH), name: z.string(), archived: z.boolean() })
  .meta({ id: 'Topic' });
export type Topic = z.infer<typeof topicSchema>;

/**
 * What a customer reads of a topic (`GET /v1/me/topics`, ADR-0042, slice 8d): its id, its name, its parent and its level, to offer the topics as a cascade when they open a
 * ticket. Not its product (it is the product of their token), not whether it was archived (only active topics are listed). A response schema is an allowlist.
 */
export const customerTopicSchema = z.object({ id, name: z.string(), parentTopicId: id.nullable(), depth: z.int().min(1).max(MAX_TOPIC_DEPTH) }).meta({ id: 'CustomerTopic' });
export type CustomerTopic = z.infer<typeof customerTopicSchema>;

/** `GET /v1/me/topics`: the whole tree of ACTIVE topics of the customer's product, by level and by name within a level (parents before their children). Not paged: a tree is small (ADR-0042). */
export const customerTopicListSchema = z.object({ items: z.array(customerTopicSchema) }).meta({ id: 'CustomerTopicList' });
export type CustomerTopicList = z.infer<typeof customerTopicListSchema>;

/**
 * ADR-0116 §9 (`GET /v1/me/aliases`): what the first selector of a group's widget offers. Its id and its label only, never its product; under it the ACTIVE subtree
 * of its level-1 topic, that topic first, in the shape and order of `GET /v1/me/topics`. A response schema is an allowlist.
 */
export const customerAliasSchema = z.object({ id, label: z.string(), topics: z.array(customerTopicSchema) }).meta({ id: 'CustomerAlias' });
export type CustomerAlias = z.infer<typeof customerAliasSchema>;

/** `GET /v1/me/aliases`: the aliases the group offers now, in the order of its administrator. Not paged: a group has at most fifty. */
export const customerAliasListSchema = z.object({ items: z.array(customerAliasSchema) }).meta({ id: 'CustomerAliasList' });
export type CustomerAliasList = z.infer<typeof customerAliasListSchema>;

/**
 * ADR-0116 §14, §15 (`GET /v1/products/:productId/aliases`): an alias of a group that points at the product, for the agents of the product (its rule editor and its
 * report filters): its id, its label, its group by id and name, and whether the group's widget offers it now (§10). Never its topic or its product. An allowlist.
 */
export const productAliasSchema = z.object({ id, label: z.string(), groupId: id, groupName: z.string(), available: z.boolean() }).meta({ id: 'ProductAlias' });
export type ProductAlias = z.infer<typeof productAliasSchema>;

/** `GET /v1/products/:productId/aliases`: group by group (oldest first), each group's aliases in its administrator's order. Not paged. */
export const productAliasListSchema = z.object({ items: z.array(productAliasSchema) }).meta({ id: 'ProductAliasList' });
export type ProductAliasList = z.infer<typeof productAliasListSchema>;

/** The page of `GET /v1/products/:productId/topics`: the topics of the product, archived ones included, newest first. STRICT: a parameter nobody declared is refused, not ignored. */
export const listTopicsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListTopicsQuery = z.infer<typeof listTopicsQuerySchema>;

/** One page of `GET /v1/products/:productId/topics`: the topics, newest first, and where the next page begins (`null` when this one was the last). */
export const topicListSchema = z.object({ items: z.array(topicSchema), nextCursor: z.string().nullable() }).meta({ id: 'TopicList' });
export type TopicList = z.infer<typeof topicListSchema>;

/**
 * `POST /v1/products/:productId/topics` (ADR-0017, ADR-0020, ADR-0042): a PRODUCT_ADMIN adds a topic to the tree of the product, under `parentTopicId` (absent or `null`: a
 * root). STRICT: the product is the path's.
 */
export const addTopicRequestSchema = z.strictObject({ name: topicName, parentTopicId: id.nullable().optional() }).meta({ id: 'AddTopicRequest' });
export type AddTopicRequest = z.infer<typeof addTopicRequestSchema>;

/** What adding a topic answers: its id. */
export const topicCreatedSchema = z.object({ id }).meta({ id: 'TopicCreated' });
export type TopicCreated = z.infer<typeof topicCreatedSchema>;

/** `PUT /v1/topics/:topicId/name` (ADR-0017): tickets keep pointing at the same topic id. STRICT. */
export const renameTopicRequestSchema = z.strictObject({ name: topicName }).meta({ id: 'RenameTopicRequest' });
export type RenameTopicRequest = z.infer<typeof renameTopicRequestSchema>;

/** `PUT /v1/topics/:topicId/parent` (ADR-0042): the topic and its subtree move under `parentTopicId`, or to the root with `null`; tickets keep the same topic ids. STRICT. */
export const moveTopicRequestSchema = z.strictObject({ parentTopicId: id.nullable() }).meta({ id: 'MoveTopicRequest' });
export type MoveTopicRequest = z.infer<typeof moveTopicRequestSchema>;

/**
 * `GET /v1/topics/:topicId/usages` (ADR-0115 §2): where a topic is used, for the delete dialog of a PRODUCT_ADMIN. The tickets that have it (any state, counted up to
 * a limit: `capped` says there are more) and its children (archived ones included) block a delete; the quick replies (shared ones listed, personal ones only counted), the automation rules (paused by a delete) and
 * the survey's excluded topics are what a delete cleans, and so are the aliases of the product groups that point at it (ADR-0116 §10). A response schema is an allowlist.
 */
export const topicUsagesSchema = z
  .object({
    topicId: id,
    productId: id,
    tickets: z.object({ count: z.int().min(0), capped: z.boolean() }),
    children: z.array(z.object({ id, name: z.string(), archived: z.boolean() })),
    cannedResponses: z.array(z.object({ id, title: z.string(), scope: z.enum(['PRODUCT', 'TEAM']) })),
    /** The personal quick replies of any agent that name the topic, archived ones included: only how many (ADR-0080: nobody but the owner sees one). */
    personalCannedResponses: z.int().min(0),
    /** ADR-0170 §1: how many articles of the academy name the topic, whatever their state; a delete takes it out of them. Optional for a reader of an older API. */
    articles: z.int().min(0).optional(),
    automationRules: z.array(z.object({ id, name: z.string(), enabled: z.boolean(), byCondition: z.boolean(), byAction: z.boolean() })),
    excludedFromSatisfactionSurvey: z.boolean(),
    /** ADR-0116 §10: the aliases of the product groups that point at the topic, with their group; a delete removes them. Optional for a reader of an older API. */
    groupAliases: z.array(z.object({ groupId: id, groupName: z.string(), aliasId: id, label: z.string() })).optional(),
  })
  .meta({ id: 'TopicUsages' });
export type TopicUsages = z.infer<typeof topicUsagesSchema>;
