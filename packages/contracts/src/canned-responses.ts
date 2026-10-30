import { z } from 'zod';
import { attachmentScanStatusSchema } from './tickets.js';

const id = z.uuid();
const instant = z.iso.datetime();

/** ADR-0080 §2: who a quick reply belongs to inside its product. */
export const cannedResponseScopeSchema = z.enum(['PRODUCT', 'TEAM', 'PERSONAL']);
/** ADR-0080 §3: `INTERNAL_ONLY` is offered only in the note composers, never in a reply to the customer (golden rule 2). */
export const cannedResponseUsageSchema = z.enum(['ANY', 'INTERNAL_ONLY']);
/** ADR-0080 §3, §9: the composers of the panel a quick reply is inserted in. */
export const cannedResponseComposerSchema = z.enum(['CUSTOMER_REPLY', 'INTERNAL_NOTE', 'ESCALATION_NOTE']);
export const cannedResponseStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);

/** ADR-0080 §6: a quick reply has at most this many topics of its product (not fixed by the ADR: a bound on a request). */
export const MAX_CANNED_RESPONSE_TOPICS = 20;
/** ADR-0080 §6: the picker answers this many replies by default, and at most 100. */
export const DEFAULT_OFFERED_CANNED_RESPONSES = 50;

// Coarse bounds on the wire: the domain counts characters as ADR-0050 does (80 for a title, 30 for a shortcut, 10,000 for a text) and names the field it refuses.
const title = z.string().max(400);
const shortcut = z.string().max(100).nullable();
const topicIds = z.array(id).max(MAX_CANNED_RESPONSE_TOPICS);
/**
 * ADR-0087 §6: markdown of the closed subset (`message-markdown`), with fields of ADR-0080 §4 only where text goes (never in a link's address), and inline images
 * and files only of the reply's own files (`![alt](attachment:<id>)`, `[name](attachment:<id>)`). Up to 10,000 characters of the stored markdown; outside the
 * subset is a 422 `INVALID_CANNED_RESPONSE` naming `text` and the rule it broke.
 */
const text = z.string().max(20_000);

/**
 * `POST /v1/canned-responses` (ADR-0080 §2-§6): a quick reply of one product in one scope. `teamId` only for the TEAM scope; a PERSONAL reply is always the caller's.
 * STRICT: the owner of a personal reply, its status and its files are never the caller's to set. A field outside the closed set (`{{ … }}`) is a 422.
 */
export const createCannedResponseRequestSchema = z
  .strictObject({
    productId: id,
    scope: cannedResponseScopeSchema,
    teamId: id.optional(),
    usage: cannedResponseUsageSchema,
    title,
    shortcut: shortcut.optional(),
    topicIds: topicIds.optional(),
    text,
  })
  .meta({ id: 'CreateCannedResponseRequest' });
export type CreateCannedResponseRequest = z.infer<typeof createCannedResponseRequestSchema>;

export const cannedResponseCreatedSchema = z.object({ id }).meta({ id: 'CannedResponseCreated' });
export type CannedResponseCreated = z.infer<typeof cannedResponseCreatedSchema>;

/** `PATCH /v1/canned-responses/:id` (ADR-0080 §6): only the fields given change; `shortcut: null` clears it. The scope and the owner never change (§2). STRICT. */
export const updateCannedResponseRequestSchema = z
  .strictObject({ usage: cannedResponseUsageSchema.optional(), title: title.optional(), shortcut: shortcut.optional(), topicIds: topicIds.optional(), text: text.optional() })
  .meta({ id: 'UpdateCannedResponseRequest' });
export type UpdateCannedResponseRequest = z.infer<typeof updateCannedResponseRequestSchema>;

/**
 * `GET /v1/canned-responses/managed`: the replies of ONE owner for its configuration page (ADR-0080 §9): a product's, a team's (`teamId`) or the caller's own.
 * Archived ones only with `includeArchived=true`. Each owner keeps at most 500, so there are no pages.
 */
export const listCannedResponsesQuerySchema = z.strictObject({ productId: id, scope: cannedResponseScopeSchema, teamId: id.optional(), includeArchived: z.stringbool().optional() });
export type ListCannedResponsesQuery = z.infer<typeof listCannedResponsesQuerySchema>;

/**
 * One of a quick reply's own files (ADR-0080 §7): its id, the name it was uploaded with, its size and what the scanner said. A `PENDING` or `INFECTED` file is
 * never inserted in a ticket. Never its hash nor where its bytes are.
 */
export const cannedResponseAttachmentSchema = z
  .object({ id, fileName: z.string(), size: z.number().int().min(0), scanStatus: attachmentScanStatusSchema })
  .meta({ id: 'CannedResponseAttachment' });
export type CannedResponseAttachment = z.infer<typeof cannedResponseAttachmentSchema>;

/** One quick reply as its configuration page lists it: its stored `usage` and its `effectiveUsage` now (a specialist team's reply is INTERNAL_ONLY, ADR-0080 §3). */
export const cannedResponseSchema = z
  .object({
    id,
    productId: id,
    scope: cannedResponseScopeSchema,
    teamId: id.nullable(),
    usage: cannedResponseUsageSchema,
    effectiveUsage: cannedResponseUsageSchema,
    title: z.string(),
    shortcut: z.string().nullable(),
    topicIds: z.array(id),
    /** Markdown of the subset (ADR-0087 §6) with its fields unresolved; its `attachment:` references are its own `attachments`. */
    text: z.string(),
    status: cannedResponseStatusSchema,
    attachmentCount: z.number().int().min(0),
    /** Its own files, in the order they were added. */
    attachments: z.array(cannedResponseAttachmentSchema),
    createdAt: instant,
    updatedAt: instant,
  })
  .meta({ id: 'CannedResponse' });
export type CannedResponse = z.infer<typeof cannedResponseSchema>;

export const cannedResponseListSchema = z.object({ items: z.array(cannedResponseSchema) }).meta({ id: 'CannedResponseList' });
export type CannedResponseList = z.infer<typeof cannedResponseListSchema>;

/** A composer writes on a ticket (the reply to the customer, internal notes) or an escalation (its notes): exactly one of the two. */
const exactlyOneTarget = (value: { readonly ticketId?: string | undefined; readonly escalationId?: string | undefined }): boolean => (value.ticketId === undefined) !== (value.escalationId === undefined);

/**
 * `GET /v1/canned-responses` (ADR-0080 §6, §9): the picker of a composer on a ticket or an escalation. `q` is looked for in the title, the shortcut and the text;
 * `scope`, `teamId` (one of the caller's teams) and `topicId` filter; `limit` is 1 to 100 (50 by default).
 */
export const listOfferedCannedResponsesQuerySchema = z
  .strictObject({
    ticketId: id.optional(),
    escalationId: id.optional(),
    composer: cannedResponseComposerSchema,
    q: z.string().max(200).optional(),
    scope: cannedResponseScopeSchema.optional(),
    teamId: id.optional(),
    topicId: id.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .refine(exactlyOneTarget, { path: ['ticketId'], error: 'validation.exactly_one_target' });
export type ListOfferedCannedResponsesQuery = z.infer<typeof listOfferedCannedResponsesQuerySchema>;

/**
 * One reply the picker offers (ADR-0080 §6): where it comes from (`scope`, and `teamName` for a team reply) so two replies with one title can be told apart, its
 * `usage` NOW, its template (`text`, resolved by the render) and whether it has the ticket's topic or an ancestor of it.
 */
export const offeredCannedResponseSchema = z
  .object({
    id,
    scope: cannedResponseScopeSchema,
    teamId: id.nullable(),
    teamName: z.string().nullable(),
    usage: cannedResponseUsageSchema,
    title: z.string(),
    shortcut: z.string().nullable(),
    topicIds: z.array(id),
    /** The stored template, markdown of the subset (ADR-0087 §6) with its fields unresolved. */
    text: z.string(),
    attachmentCount: z.number().int().min(0),
    matchesTicketTopic: z.boolean(),
  })
  .meta({ id: 'OfferedCannedResponse' });
export type OfferedCannedResponse = z.infer<typeof offeredCannedResponseSchema>;

export const offeredCannedResponseListSchema = z.object({ items: z.array(offeredCannedResponseSchema) }).meta({ id: 'OfferedCannedResponseList' });
export type OfferedCannedResponseList = z.infer<typeof offeredCannedResponseListSchema>;

/** `POST /v1/canned-responses/:id/render` (ADR-0080 §5): the ticket or escalation and the composer the reply goes into. STRICT. */
export const renderCannedResponseRequestSchema = z
  .strictObject({ ticketId: id.optional(), escalationId: id.optional(), composer: cannedResponseComposerSchema })
  .refine(exactlyOneTarget, { path: ['ticketId'], error: 'validation.exactly_one_target' })
  .meta({ id: 'RenderCannedResponseRequest' });
export type RenderCannedResponseRequest = z.infer<typeof renderCannedResponseRequestSchema>;

/**
 * ADR-0080 §7: why a file of the reply was not inserted: the scanner is still at it (`SCAN_PENDING`) or found something (`INFECTED`); the composer takes no files
 * (`COMPOSER_WITHOUT_FILES`, the escalation's notes); the caller may not upload on the ticket (`UPLOAD_NOT_ALLOWED`); or it could not be copied now (`NOT_AVAILABLE`).
 */
export const cannedResponseSkipReasonSchema = z.enum(['SCAN_PENDING', 'INFECTED', 'COMPOSER_WITHOUT_FILES', 'UPLOAD_NOT_ALLOWED', 'NOT_AVAILABLE']).meta({ id: 'CannedResponseSkipReason' });

/**
 * The text with its fields resolved for that ticket and the agent who asked; it goes only to their composer and is never stored. `attachments`: the copies of the
 * reply's files, now pending uploads of the ticket for the caller, to send with the note or the reply as `attachmentIds` (each `id`). `skipped`: the files left out.
 * ADR-0087 §6: `text` is markdown of the subset (`textFormat: MARKDOWN`) whose `attachment:` references point at those copies: a field's value is literal escaped
 * text, and a reference to a file that was not copied is written as its text (an image's alt, a file's name). For `ESCALATION_NOTE`, whose notes are plain
 * text, `text` is the plain text of it (`textFormat: PLAIN`).
 */
export const renderedCannedResponseSchema = z
  .object({
    cannedResponseId: id,
    text: z.string(),
    textFormat: z.enum(['PLAIN', 'MARKDOWN']),
    attachments: z.array(cannedResponseAttachmentSchema),
    skipped: z.array(z.object({ fileName: z.string(), reason: cannedResponseSkipReasonSchema })),
  })
  .meta({ id: 'RenderedCannedResponse' });
export type RenderedCannedResponse = z.infer<typeof renderedCannedResponseSchema>;

/** One change of a product or team reply (ADR-0080 §10): its kind, who made it and when. Never the title or the text. */
export const cannedResponseHistoryEntrySchema = z
  .object({
    change: z.enum(['CREATED', 'UPDATED', 'ARCHIVED', 'RESTORED', 'DELETED']),
    actor: z.object({ type: z.enum(['AGENT', 'CONTACT', 'SERVICE', 'SYSTEM']), id: z.string() }),
    occurredAt: instant,
  })
  .meta({ id: 'CannedResponseHistoryEntry' });
export type CannedResponseHistoryEntry = z.infer<typeof cannedResponseHistoryEntrySchema>;

/** `GET /v1/canned-responses/:id/history`: newest first; empty for a personal reply, which is never audited. */
export const cannedResponseHistorySchema = z.object({ items: z.array(cannedResponseHistoryEntrySchema) }).meta({ id: 'CannedResponseHistory' });
export type CannedResponseHistory = z.infer<typeof cannedResponseHistorySchema>;
