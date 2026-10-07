import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
/** A topic name as the domain keeps it: trimmed, in one Unicode form (so 100 characters are 100 however the accents were typed). `apps/api/test/topics-contract-limits.spec.ts` ties the limit to the domain's. */
const topicName = z.string().trim().normalize('NFC').min(1).max(100);

/** What a PRODUCT_ADMIN reads of a topic (ADR-0017, ADR-0020): its name and whether it was archived (a topic in use is archived, never deleted). A response schema is an allowlist: bookkeeping never leaves. */
export const topicSchema = z.object({ id, productId: id, name: z.string(), archived: z.boolean() }).meta({ id: 'Topic' });
export type Topic = z.infer<typeof topicSchema>;

/** The page of `GET /v1/products/:productId/topics`: the topics of the product, archived ones included, newest first. STRICT: a parameter nobody declared is refused, not ignored. */
export const listTopicsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListTopicsQuery = z.infer<typeof listTopicsQuerySchema>;

/** One page of `GET /v1/products/:productId/topics`: the topics, newest first, and where the next page begins (`null` when this one was the last). */
export const topicListSchema = z.object({ items: z.array(topicSchema), nextCursor: z.string().nullable() }).meta({ id: 'TopicList' });
export type TopicList = z.infer<typeof topicListSchema>;

/** `POST /v1/products/:productId/topics` (ADR-0017, ADR-0020): a PRODUCT_ADMIN adds a topic to the flat list of the product. STRICT: the product is the path's. */
export const addTopicRequestSchema = z.strictObject({ name: topicName }).meta({ id: 'AddTopicRequest' });
export type AddTopicRequest = z.infer<typeof addTopicRequestSchema>;

/** What adding a topic answers: its id. */
export const topicCreatedSchema = z.object({ id }).meta({ id: 'TopicCreated' });
export type TopicCreated = z.infer<typeof topicCreatedSchema>;

/** `PUT /v1/topics/:topicId/name` (ADR-0017): tickets keep pointing at the same topic id. STRICT. */
export const renameTopicRequestSchema = z.strictObject({ name: topicName }).meta({ id: 'RenameTopicRequest' });
export type RenameTopicRequest = z.infer<typeof renameTopicRequestSchema>;
