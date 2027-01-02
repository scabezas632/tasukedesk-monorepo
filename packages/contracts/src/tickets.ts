import { z } from 'zod';
import { frozenMark } from './frozen-data.js';
import { problemDetailsSchema } from './problem-details.js';
import { MAX_MARKDOWN_MESSAGE_BODY, MESSAGE_BODY_FORMATS } from './message-markdown.js';
import { acceptsSchema, customFieldFillSchema, customFieldTrustSchema, customFieldTypeSchema, MAX_ACTIVE_CUSTOM_FIELDS, maxFilesSchema } from './custom-fields.js';
import { MCP_OAUTH_CLIENT_IDS } from './mcp-client-ids.js';
import { bounceCodeSchema, importedExternalNumberSchema, importSystemSchema, ticketCustomFieldDataSchema } from './ticketing-events.js';

const id = z.uuid();
const instant = z.iso.datetime();
/** What a message may hold: generous for an e-mail, small enough that a request cannot be used to fill the store. The domain checks it again (it owns the rule). */
const MAX_BODY = 20_000;
const body = z.string().min(1).max(MAX_BODY);

/**
 * ADR-0087 §1: where the body of a message comes from. `MARKDOWN`: an agent wrote it in the closed subset of `@tasuke/contracts/message-markdown` (render it
 * with that parser, never as HTML); `PLAIN`: the customer or another system wrote it, or it was stored before the format, and it is shown as text.
 */
export const messageBodyFormatSchema = z.enum(MESSAGE_BODY_FORMATS).meta({ id: 'MessageBodyFormat' });

/**
 * What the creator says a ticket is about, and what the help desk rewrites (ADR-0039): trimmed and in NFC as the domain keeps it, so 200 characters are 200 characters however the
 * accents were typed. PERSONAL DATA (a person typed it). The domain checks it again (one line, no control character) and answers 422 `INVALID_TICKET_DATA` naming `subject`.
 */
const subject = z.string().trim().normalize('NFC').min(1).max(200);
/** The first characters of the first customer message (ADR-0039), as the API derives them: at most 140 UTF-16 units, the length `excerptOf` cuts at. */
const excerpt = z.string().max(140);
/**
 * What the customer reads as the subject of their ticket (ADR-0043): their own words, the subject the ticket was opened with or else the excerpt of the first message. Never
 * the help desk's working subject (golden rule 2). PERSONAL DATA: the customer's own text, back to them.
 */
const customerSubject = z.string().max(200);

const priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
/** Slack is not an intake source: ADR-0033 is only a proposal. `INTERNAL`: an internal request opened from another ticket (ADR-0110 §2). */
const source = z.enum(['WEB', 'EMAIL', 'API', 'INTERNAL']);
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
/** Why a ticket is discarded (ADR-0024): the same closed set as the event. `MOVED` (ADR-0095 §3): it was moved to another product. */
const discardReason = z.enum(['SPAM', 'AUTOMATED', 'NOT_SUPPORT', 'MOVED']);
/** The reasons a request to discard takes: every one but `MOVED`, which only a move to another product gives (ADR-0095 §3). */
const discardRequestReason = z.enum(['SPAM', 'AUTOMATED', 'NOT_SUPPORT']);
/**
 * ADR-0078 §5: where an imported ticket came from and the number it had there (`ZENDESK`, `12345`: the panel shows «Zendesk #12345»). Both present only for an
 * imported ticket, absent for every other one; agents only, the customer's views never carry them. Optional, so clients of before keep reading (ADR-0016).
 */
const importedSource = { importedFrom: importSystemSchema.optional(), externalNumber: importedExternalNumberSchema.optional() };

/**
 * Who a product backend opens a ticket for: an address and, when it has one, a name. PERSONAL DATA, so it only ever reaches the
 * contacts context. A customer on the widget sends none: their token says who they are. Only the length of the address is checked
 * here, on purpose: what an address is belongs to the contacts domain (`normalizeEmail`), which refuses a malformed one with a 422
 * `INVALID_TICKET_DATA` before anything is written, and a second validator on the wire would disagree with it (internationalized
 * domains, plus tags). The two lengths are tied together by a test of the API. The domain trims what it keeps (and keeps a name in NFC), so
 * the wire measures the TRIMMED text too: 200 characters padded with blanks are 200 characters, not a request refused for its length. The
 * document still says `maxLength` of the value itself, which is what a client may rely on.
 */
const requester = z.strictObject({ email: z.string().trim().min(3).max(254), displayName: z.string().trim().normalize('NFC').min(1).max(200).optional() });

/**
 * The pending uploads a message carries (ADR-0049 §1): ids of `POST /v1/tickets/:id/attachments`, uploaded by the same agent on the same ticket, or, for a
 * customer's new ticket or reply, of `POST /v1/me/attachments`, uploaded by the same contact in the same product (ADR-0111 §1). Bounded here only so that a
 * request stays small; how many a message may carry is the installation's (ADR-0049 §2, 10 by default), a 422.
 */
const attachmentIds = z.array(id).max(100);

/** A side of the customer's window, in whole CSS pixels. */
const viewportSide = z.int().min(1).max(100_000);

/**
 * ADR-0118 §8: the system context of a new ticket, what the widget reads on its own when it sends (nothing the customer is asked): the page it was opened from
 * (`origin + pathname` and the title) and the customer's technical data, summarized (never the whole user agent). STRICT, every member optional. The address is
 * any text up to 2000 characters ON PURPOSE: the API keeps only `origin + pathname` of an `https` address (or `http` on loopback) whose origin the widget allows
 * (ADR-0044), and DROPS anything else without refusing the ticket. The other members are only bounded here (the widget cuts them before sending); the domain
 * trims them and drops what is left empty. Agents only: no customer view, event or integration carries it (golden rule 7).
 */
export const systemContextRequestSchema = z
  .strictObject({
    sourcePage: z.strictObject({ url: z.string().max(2000), title: z.string().max(200).optional() }).optional(),
    browser: z.string().max(60).optional(),
    os: z.string().max(60).optional(),
    viewport: z.strictObject({ width: viewportSide, height: viewportSide }).optional(),
    language: z.string().max(35).optional(),
    widgetVersion: z.string().max(40).optional(),
  })
  .meta({ id: 'SystemContextRequest' });
export type SystemContextRequest = z.infer<typeof systemContextRequestSchema>;

/** ADR-0118 §8, §10: the system context the API kept, for the «Contexto» of the ticket detail (read-only); each member `null` when it was not sent or was dropped. */
export const systemContextSchema = z
  .object({
    sourcePage: z.object({ url: z.string(), title: z.string().nullable() }).nullable(),
    browser: z.string().nullable(),
    os: z.string().nullable(),
    viewport: z.object({ width: viewportSide, height: viewportSide }).nullable(),
    language: z.string().nullable(),
    widgetVersion: z.string().nullable(),
  })
  .meta({ id: 'SystemContext' });
export type SystemContext = z.infer<typeof systemContextSchema>;

/**
 * ADR-0118 §7: a HOST SELECT's value as a product's backend (an API key) or an agent gives it: the option's `value` (up to 100 characters) and its `label` (up to 120),
 * which the ticket keeps as the snapshot; a HOST MULTI_SELECT's is a list of them (Q8). A customer never sends one: their HOST value is a plain option value (or a
 * list of them) of their token. Bounded loosely here; the API checks
 * the limits per key (`TOO_LONG`, `EMPTY`).
 */
export const labelledCustomFieldValueSchema = z.strictObject({ value: z.string().max(1000), label: z.string().max(1000) }).meta({ id: 'LabelledCustomFieldValue' });
export type LabelledCustomFieldValue = z.infer<typeof labelledCustomFieldValueSchema>;

/** ADR-0118 §2, Q8: the most items a MULTI_SELECT value takes in a request: the options a token may offer for one HOST field (a STATIC one has at most 100). */
const MAX_MULTI_SELECT_ITEMS = 200;

/**
 * ADR-0118 §3, §7, §10: the custom field values a request gives, by the field's `key`: a string (TEXT, DATE as `YYYY-MM-DD`, a SELECT's option value), a number, a
 * boolean, a `{ value, label }` for a HOST SELECT from a product's backend or an agent, a list of option values for a MULTI_SELECT (Q8) or, for a HOST MULTI_SELECT
 * from a product's backend or an agent, a list of `{ value, label }`, and `null` for "no value" (nothing is stored at opening; an edit clears the field, a
 * MULTI_SELECT included: an empty list is refused as `EMPTY`). The API validates each one against the product's catalog and the ticket's topic (a customer's HOST
 * value against the options of the token of the same request) and answers 422 `CUSTOM_FIELD_NOT_AVAILABLE` or `CUSTOM_FIELD_INVALID` with `customFieldErrors`
 * naming each refused key.
 */
export const customFieldValuesRequestSchema = z
  .record(
    z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/),
    z
      .union([
        z.string().max(1000),
        z.number(),
        z.boolean(),
        labelledCustomFieldValueSchema,
        z.array(z.string().max(1000)).max(MAX_MULTI_SELECT_ITEMS),
        z.array(labelledCustomFieldValueSchema).max(MAX_MULTI_SELECT_ITEMS),
      ])
      .nullable(),
  )
  .refine((values) => Object.keys(values).length <= MAX_ACTIVE_CUSTOM_FIELDS, { message: 'too_many_custom_fields' })
  .meta({ id: 'CustomFieldValuesRequest' });
export type CustomFieldValuesRequest = z.infer<typeof customFieldValuesRequestSchema>;

/**
 * ADR-0143 §3, §12: a file of a `FILE` custom field's value as its readers see it: what its attachment row says, never where its bytes are. The name is personal
 * data, for whoever reads the field only, and `null` once the file expired (ADR-0072 §8), which is exactly when `expired` is true.
 */
export const customFieldFileSchema = z
  .object({
    id,
    filename: z.string().nullable(),
    size: z.number().int().min(0),
    contentType: z.string(),
    expired: z.boolean(),
    /** ADR-0143 §9, ADR-0095 §4: present (true) only while the copy a move or a split made of this file waits for its bytes («copiando»): agents only. */
    copying: z.literal(true).optional(),
    /** ADR-0195 §3: present (true) only for a file the antivirus could not look into (`UNSCANNABLE`): a client asks its reader before it downloads one. */
    unscannable: z.literal(true).optional(),
  })
  .meta({ id: 'CustomFieldFile' });
export type CustomFieldFile = z.infer<typeof customFieldFileSchema>;

/**
 * ADR-0194: a file of the customer that nobody may download, as the customer reads it: `CHECKING` while the antivirus has not answered yet, `NOT_ACCEPTED` when
 * it found something (never what). Only in the customer's view, apart from the files they may download. The name is personal data, for whoever reads the message.
 */
export const customerHeldFileSchema = z
  .object({ id, filename: z.string(), size: z.number().int().min(0), contentType: z.string(), state: z.enum(['CHECKING', 'NOT_ACCEPTED']) })
  .meta({ id: 'CustomerHeldFile' });
export type CustomerHeldFile = z.infer<typeof customerHeldFileSchema>;

/**
 * ADR-0118 §3: one value a ticket keeps: its field by id and key, the `type` and `fill` the field had when the value was written (absent `type`: a value written
 * before phase 3, whose field's type the catalog still knows), the `trust` of a CONTEXT value, the typed value (a MULTI_SELECT's is the list of chosen option
 * values) and, for a SELECT or MULTI_SELECT, the label snapshot of its option(s) when it was saved.
 */
export const ticketCustomFieldValueSchema = z
  .object({
    fieldId: id,
    key: z.string(),
    type: customFieldTypeSchema.optional(),
    fill: customFieldFillSchema,
    trust: customFieldTrustSchema.optional(),
    value: ticketCustomFieldDataSchema,
    label: z.union([z.string(), z.array(z.string())]).optional(),
    /**
     * ADR-0143 §3, §12: only a `FILE` value: its files, in the order of `value` (the list of their attachment ids), with the name, size and type of each. The
     * customer's view lists only the files they may download. Optional so that a value written by hand, a list row and the clients of before keep parsing.
     */
    files: z.array(customFieldFileSchema).optional(),
    /** ADR-0194 §4: only a `FILE` value in the customer's view: its files the antivirus holds back, which `files` leaves out; absent when there is none. */
    heldFiles: z.array(customerHeldFileSchema).optional(),
  })
  .meta({ id: 'TicketCustomFieldValue' });
export type TicketCustomFieldValue = z.infer<typeof ticketCustomFieldValueSchema>;

/**
 * ADR-0118 §10: a field the customer may edit on their ticket, empty or not: how it is shown (label, help, type, the options of a SELECT) and whether it may be left
 * empty. Never whether it is shared with integrations.
 */
export const customerEditableCustomFieldSchema = z
  .object({
    fieldId: id,
    key: z.string(),
    label: z.string(),
    help: z.string().nullable(),
    type: customFieldTypeSchema,
    options: z.array(z.object({ value: z.string(), label: z.string() })),
    required: z.boolean(),
    /** ADR-0143 §2: only for a `FILE` field: how many files it admits and the categories it accepts (empty: any type the installation allows). */
    maxFiles: maxFilesSchema.optional(),
    accepts: acceptsSchema.optional(),
  })
  .meta({ id: 'CustomerEditableCustomField' });
export type CustomerEditableCustomField = z.infer<typeof customerEditableCustomFieldSchema>;

/**
 * `PUT /v1/tickets/{id}/custom-fields` (an agent with a role in the product) and `PUT /v1/me/tickets/{id}/custom-fields` (the customer, only the fields visible to
 * them): the values to set or, with `null`, clear; the ones not named stay. STRICT.
 */
export const changeTicketCustomFieldsRequestSchema = z.strictObject({ values: customFieldValuesRequestSchema }).meta({ id: 'ChangeTicketCustomFieldsRequest' });
export type ChangeTicketCustomFieldsRequest = z.infer<typeof changeTicketCustomFieldsRequestSchema>;

/** The values of the ticket after a change: all of them for an agent, the ones visible to the customer for the customer. */
export const ticketCustomFieldsSchema = z.object({ customFields: z.array(ticketCustomFieldValueSchema) }).meta({ id: 'TicketCustomFields' });
export type TicketCustomFields = z.infer<typeof ticketCustomFieldsSchema>;

/** Why one key was refused: a value problem of its type, `REQUIRED` or `NOT_AVAILABLE`. Never the value. */
export const customFieldErrorSchema = z
  .object({ key: z.string(), reason: z.enum(['TYPE', 'EMPTY', 'TOO_LONG', 'MULTILINE', 'INVALID_DATE', 'NOT_AN_OPTION', 'REQUIRED', 'NOT_AVAILABLE']) })
  .meta({ id: 'CustomFieldError' });
export type CustomFieldError = z.infer<typeof customFieldErrorSchema>;

/** 422 `CUSTOM_FIELD_NOT_AVAILABLE` / `CUSTOM_FIELD_INVALID` (ADR-0118 §3): every refused key with its reason, in catalog order; nothing was written. */
export const customFieldsProblemSchema = problemDetailsSchema
  .extend({ code: z.enum(['CUSTOM_FIELD_NOT_AVAILABLE', 'CUSTOM_FIELD_INVALID']), customFieldErrors: z.array(customFieldErrorSchema).min(1) })
  .meta({ id: 'CustomFieldsProblem' });
export type CustomFieldsProblem = z.infer<typeof customFieldsProblemSchema>;

/**
 * ADR-0118 §8: the product's context of a new ticket, by the key of a `CONTEXT` field: text, a number or a SELECT's option value. Never refused for its content: the
 * API keeps a value only for an active `CONTEXT` field of its type (TEXT up to 200 characters, NUMBER, a static option), through the channel of the field's `trust` (from
 * the widget, `PAGE` fields only; `TOKEN` ones come from the customer's token; a product backend with an API key fills both), from the first 20 keys, and DROPS the
 * rest silently. Only bounded here, as a malformed request (422): up to 100 keys of up to 100 characters, text up to 1000. Agents only; never in a log line or an event.
 */
export const ticketContextRequestSchema = z
  .record(z.string().min(1).max(100), z.union([z.string().max(1000), z.number(), z.boolean()]).nullable())
  .refine((values) => Object.keys(values).length <= 100, { message: 'too_many_context_keys' })
  .meta({ id: 'TicketContextRequest' });
export type TicketContextRequest = z.infer<typeof ticketContextRequestSchema>;

/**
 * `POST /v1/tickets`: a customer through the widget (token of their product + `product-key`) or a product backend with an API key
 * that holds `tickets:create`. STRICT on purpose: the product comes from whoever calls (the key, the token), never from the body,
 * and the status, the owner team, the source and the priority are the system's, so a key that is not declared is refused instead of
 * being quietly ignored. `externalId` is the sender's own id for the request: a retry with the same one answers the same ticket (it is
 * trimmed, as the domain keeps it). A backend must name the `requester`; for a customer it is not read. The optional `subject` (ADR-0039) is what the creator says the ticket is about.
 */
export const openTicketRequestSchema = z
  .strictObject({
    body,
    externalId: z.string().trim().min(1).max(200).optional(),
    topicId: id.optional(),
    /** ADR-0116 §9: required with `group-key`, the alias the customer chose (it names the product); with `product-key` or an API key, 422 `ALIAS_NOT_AVAILABLE`. */
    aliasId: id.optional(),
    subject: subject.optional(),
    requester: requester.optional(),
    /** ADR-0111 §1: a customer's pending uploads (`POST /v1/me/attachments`); the text is still required. A service that sends any gets 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED`. */
    attachmentIds: attachmentIds.optional(),
    /** ADR-0118 §8: where the ticket was opened and the customer's technical data; the API drops what it may not keep and never refuses the ticket for it. */
    systemContext: systemContextRequestSchema.optional(),
    /** ADR-0118 §3, §6: the custom field values of the form, by key. The REQUIRED fields of the topic (conditions included) must have one. */
    customFields: customFieldValuesRequestSchema.optional(),
    /** ADR-0118 §8: the product's context (`CONTEXT` fields), dropped silently where it does not fit; never refuses the ticket for its content. */
    context: ticketContextRequestSchema.optional(),
    /** ADR-0173 §4: the bulletin a customer writes about: the ticket is born linked to it. One that their widget does not show, or that a service names, is ignored; never refuses the ticket. */
    bulletinId: id.optional(),
  })
  .meta({ id: 'OpenTicketRequest' });
export type OpenTicketRequest = z.infer<typeof openTicketRequestSchema>;

/** What a request that opened (or, retried, found) a ticket answers: its id and the number people use. */
export const ticketOpenedSchema = z.object({ id, number: z.string() }).meta({ id: 'TicketOpened' });
export type TicketOpened = z.infer<typeof ticketOpenedSchema>;

/**
 * The body of `POST /v1/tickets/:id/messages`: a customer message, PUBLIC (the route's), and the customer's pending uploads it carries (ADR-0111 §1). The text
 * may be empty when files go with it (ADR-0049 §7); text and files both missing are refused (422 naming `body`). The author comes from who calls.
 */
export const ticketMessageRequestSchema = z
  .strictObject({ body: z.string().max(MAX_BODY), attachmentIds: attachmentIds.optional() })
  .refine((value) => value.body.trim() !== '' || (value.attachmentIds?.length ?? 0) > 0, { path: ['body'], error: 'validation.required' })
  .meta({ id: 'TicketMessageRequest' });
export type TicketMessageRequest = z.infer<typeof ticketMessageRequestSchema>;

export const messageCreatedSchema = z.object({ id }).meta({ id: 'MessageCreated' });

/**
 * A body that may be empty when files go with it (ADR-0049 §7, modifies ADR-0034 §4). Text and files both missing are refused here as they are by the domain
 * (422 naming `body`). What an agent writes is markdown of the closed subset (ADR-0087 §1-§3): its limit is on the markdown, and the API refuses one outside the
 * subset with 422 `INVALID_MESSAGE_MARKDOWN` naming `body` and the rule it broke (`reason`); `attachment:<id>` references name files of `attachmentIds` only.
 */
const textOrFiles = { body: z.string().max(MAX_MARKDOWN_MESSAGE_BODY), attachmentIds: attachmentIds.optional() };
const hasTextOrFiles = (value: { readonly body: string; readonly attachmentIds?: readonly string[] | undefined }): boolean => value.body.trim() !== '' || (value.attachmentIds?.length ?? 0) > 0;
const withFiles = () => z.strictObject(textOrFiles).refine(hasTextOrFiles, { path: ['body'], error: 'validation.required' });

/** The body of `POST /v1/tickets/:id/notes`: the text of an INTERNAL note and the files it carries (ADR-0049). The visibility is the route's. */
export const noteRequestSchema = withFiles().meta({ id: 'NoteRequest' });
export type NoteRequest = z.infer<typeof noteRequestSchema>;

/**
 * ADR-0049 §5: what the antivirus said; `NOT_SCANNED` without one (the panel says so). `PENDING` and `INFECTED` are never served nor sent. `UNSCANNABLE`
 * (ADR-0193 §4) is a file it could not look into, such as one with a password: served and sent like a clean one, for its reader to be warned about.
 */
export const attachmentScanStatusSchema = z.enum(['NOT_SCANNED', 'PENDING', 'CLEAN', 'INFECTED', 'UNSCANNABLE']).meta({ id: 'AttachmentScanStatus' });

/**
 * A file of a message as its readers see it (ADR-0049), and what an upload answers: the name the person gave it (PERSONAL DATA: only to whoever reads the
 * message), the type detected from its content, its size and what the scanner said. Never where its bytes are: they are downloaded through the API only.
 * An expired file (ADR-0072 §8) keeps its type and size; its name is `null` and its download answers 410.
 */
export const attachmentSchema = z
  .object({
    id,
    /** `null` exactly when `expiredAt` is set: the name was deleted with the bytes (ADR-0072 §8). */
    filename: z.string().nullable(),
    contentType: z.string(),
    size: z.number().int().min(0),
    scanStatus: attachmentScanStatusSchema,
    /** Made by Tasuke from an e-mail (ADR-0048 §6: the original HTML, the whole text of a long body): agents only, never in the customer's view. */
    derived: z.boolean().optional(),
    /**
     * ADR-0095 §4: present (true) only while the copy of a file of a moved or split ticket waits for its bytes («copiando»): agents only, and never downloaded
     * meanwhile; the customer's view leaves the file out until it is copied.
     */
    copying: z.literal(true).optional(),
    /** When the retention of the organization deleted the file (ADR-0072 §8); `null` while it is kept. */
    expiredAt: instant.nullable(),
    /**
     * ADR-0143 §3, §4: the `FILE` custom field the file is in now, so the panel can label a file of the first message with it («Factura»); absent for a file in no
     * field. A file taken out of its field leaves it, and stays a file of its message.
     */
    customFieldId: id.optional(),
  })
  .refine((file) => (file.filename === null) === (file.expiredAt !== null), { message: 'filename is null exactly when the file expired', path: ['filename'] })
  .meta({ id: 'Attachment' });

/** `GET /v1/me/attachments/rules` (ADR-0162 §3): what the installation takes from a customer, for the widget to check before it uploads. Configuration, not personal data. */
export const customerAttachmentRulesSchema = z
  .object({
    /** One file, in bytes. */
    maxFileBytes: z.int().positive(),
    maxFilesPerMessage: z.int().positive(),
    /** The files of one message together, in bytes. */
    maxMessageBytes: z.int().positive(),
    /** The extensions a file may have, lower case and without the dot; the types the installation added come last. */
    extensions: z.array(z.string()),
  })
  .meta({ id: 'CustomerAttachmentRules' });
export type CustomerAttachmentRules = z.infer<typeof customerAttachmentRulesSchema>;

const textSpan = z.object({ start: z.number().int().min(0), length: z.number().int().min(1) });

/**
 * ADR-0167 §1: a message an e-mail quotes, as offsets of `body` (UTF-16 code units, like `inlineImages`): `start`/`length` is the whole of it, `textStart` where its
 * own words start and `depth` how many `>` each of its lines carries. `author` and `date` are the pieces of the body that name them, as the e-mail wrote them
 * (never verified), `null` when it does not say. Agents only, like the body.
 */
export const quotedMessageSchema = z
  .object({
    start: z.number().int().min(0),
    length: z.number().int().min(1),
    textStart: z.number().int().min(0),
    depth: z.number().int().min(0),
    author: textSpan.nullable(),
    date: textSpan.nullable(),
  })
  .meta({ id: 'QuotedMessage' });
export type QuotedMessage = z.infer<typeof quotedMessageSchema>;

/**
 * What the agents read of a message that came by e-mail (ADR-0048 §4, §6): whether its sender passed SPF or DKIM aligned with From (the panel marks it «not
 * verified» otherwise), where the quoted history starts in the body (folded by the panel), whether the body was cut at 20,000 characters (the whole text is a
 * derived file), and the files that were not kept, with why. ADR-0073: where the customer's signature starts (before the quote; folded by the panel, `null`
 * when none was found or the e-mail came before it), and the `[image: X]` markers of the body that stand for an attachment of the message (the panel shows
 * the image in place when it is raster and still kept, else the marker's text). ADR-0167: the messages the body quotes, from the first one to its end, the newest
 * first; absent when there are none or they could not be told apart.
 */
export const messageEmailSchema = z
  .object({
    senderAuthenticated: z.boolean(),
    quoteStart: z.number().int().min(0).nullable(),
    truncated: z.boolean(),
    rejectedAttachments: z.array(z.object({ filename: z.string(), size: z.number().int().min(0), reason: z.enum(['TOO_LARGE', 'TOO_MANY', 'TYPE_NOT_ALLOWED', 'MACROS', 'EMPTY']) })),
    signatureStart: z.number().int().min(0).nullable(),
    inlineImages: z.array(z.object({ start: z.number().int().min(0), length: z.number().int().min(1), attachmentId: id })),
    quotedMessages: z.array(quotedMessageSchema).optional(),
  })
  .meta({ id: 'MessageEmail' });
export type MessageEmail = z.infer<typeof messageEmailSchema>;

/**
 * ADR-0108 §4, §5: a link of a PLAIN body, as offsets of `body` (UTF-16 code units, like `inlineImages`): `start`/`length` is the text the panel shows as a
 * link to `href` (through `/redirect`), and `hiddenStart`/`hiddenLength` the address written right after it (` <url>`, ` [url]`), which the panel hides.
 * Agents only: the address is personal data, like the body.
 */
export const messageLinkSchema = z
  .object({
    start: z.number().int().min(0),
    length: z.number().int().min(1),
    hiddenStart: z.number().int().min(0),
    hiddenLength: z.number().int().min(1),
    href: z.url({ protocol: /^https?$/ }),
  })
  .meta({ id: 'MessageLink' });
export type MessageLink = z.infer<typeof messageLinkSchema>;

/**
 * ADR-0137 §5: a data table of a PLAIN body (an e-mail's), as offsets of `body` (UTF-16 code units, like `links`): `start`/`length` is the text written in
 * columns of spaces, which the panel draws in a fixed-width font without cutting its lines. Agents only, like the body.
 */
export const messageTableSchema = z
  .object({
    start: z.number().int().min(0),
    length: z.number().int().min(1),
  })
  .meta({ id: 'MessageTable' });
export type MessageTable = z.infer<typeof messageTableSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;

/** The delivery state of a reply (ADR-0008, ADR-0048 §9, ADR-0061): `SCHEDULED → SENDING → SENT | FAILED`, `SENT → FAILED` (bounce), `SCHEDULED → CANCELLED`, `FAILED → SCHEDULED`. */
export const deliveryStatusSchema = z.enum(['SCHEDULED', 'SENDING', 'SENT', 'FAILED', 'CANCELLED']).meta({ id: 'DeliveryStatus' });
export type DeliveryStatus = z.infer<typeof deliveryStatusSchema>;

/**
 * Why a reply failed for good (ADR-0048 §9): a closed set, never a provider's text. `BOUNCED`: it was SENT and its delivery report said it bounced (ADR-0061 §4).
 * `ATTACHMENTS_EXPIRED`: a file of the reply expired under the retention policy before it left (ADR-0072 §8), so it can never be sent with it.
 */
export const replyFailureReasonSchema = z.enum(['RECIPIENT_REJECTED', 'MESSAGE_REJECTED', 'RETRIES_EXHAUSTED', 'ATTACHMENTS_NOT_CLEARED', 'ATTACHMENTS_EXPIRED', 'MAILBOX_READ_ONLY', 'DATA_FROZEN', 'BOUNCED']).meta({ id: 'ReplyFailureReason' });

/** Why a reply bounced (ADR-0061 §6), from the class and subject of the report's `Status`: a closed set, never the report's text (it may carry the customer's address). */
export const replyBounceCodeSchema = bounceCodeSchema.meta({ id: 'ReplyBounceCode' });

/**
 * A reply as the agents read it: its delivery state, when it is (or was) due, when it was delivered, why it failed, and the product signature resolved when
 * it was written (ADR-0048 §8: what the panel shows is what leaves). The signature may name the agent: agents only, like the body. `waitingForChannelSince`:
 * since when a reply that is SENDING waits for its channel (no mailbox configured, a disconnected one, ADR-0048 §9), `null` while it does not wait. `bounceCode`: why
 * a reply that FAILED with `BOUNCED` bounced (ADR-0061 §6), `null` for any other. `deliveryDelayedAt`: when the last report that the delivery of a SENT reply is delayed
 * arrived (ADR-0061 §4: it stays SENT), `null` without one; a resend clears both. `commonReplyId`: the common reply that holds the reply, by id (ADR-0076 §5:
 * it is undone with the others from the common reply, never on its own), `null` for any other; optional on the wire only so that an older answer still reads.
 * `requestMissingFields`: its e-mail has the link to complete the missing fields (ADR-0145 §8), or will have it when it leaves; absent for any other, also one that asked when
 * nothing was missing any more.
 */
export const replyDeliverySchema = z
  .object({
    status: deliveryStatusSchema,
    sendAt: instant,
    sentAt: instant.nullable(),
    failureReason: replyFailureReasonSchema.nullable(),
    signature: z.string().nullable(),
    waitingForChannelSince: instant.nullable(),
    bounceCode: replyBounceCodeSchema.nullable(),
    deliveryDelayedAt: instant.nullable(),
    commonReplyId: id.nullable().optional(),
    requestMissingFields: z.boolean().optional(),
    /** ADR-0150 §5: the reply is the e-mail the agent sent from their own mailbox; Tasuke sent nothing. Absent on every other reply. */
    fromAgentEmail: z.literal(true).optional(),
    /** ADR-0153 §9: the MCP client whose assistant wrote the reply for the agent («vía Claude»); agents only, never in the customer's view. Absent on every other reply. */
    viaMcpClient: z.enum(MCP_OAUTH_CLIENT_IDS).optional(),
  })
  .meta({ id: 'ReplyDelivery' });
export type ReplyDelivery = z.infer<typeof replyDeliverySchema>;

/**
 * One e-mail address an agent adds to or removes from the copy of a ticket (ADR-0141 §6): a valid address, trimmed. The API keeps it normalized (lower case). PERSONAL DATA:
 * it travels in a body, never in a path or a query, so that it stays out of the access logs.
 */
const participantAddress = z.string().trim().pipe(z.email().max(254));
/** What an agent adds to the copy of a ticket and what it removes, at most the 50 a copy holds each; either list may be left out. STRICT. */
const participantChange = { add: z.array(participantAddress).max(50).optional(), remove: z.array(participantAddress).max(50).optional() };

/** The copy changes a reply carries (ADR-0141 §3, §8): applied to the ticket when the reply is delivered, not before. PERSONAL DATA. */
export const replyCopyChangeSchema = z.strictObject(participantChange).meta({ id: 'ReplyCopyChange' });
export type ReplyCopyChange = z.infer<typeof replyCopyChangeSchema>;

/**
 * The body of `POST /v1/tickets/:id/replies`: the text of a reply to the customer and the files it sends (ADR-0049, at most 18 MB together by default). The
 * signature is the product's, added by the API (ADR-0048 §8).
 */
/**
 * The body of `POST /v1/tickets/:id/replies`. `awaitCustomerReply` is «Esperar respuesta del cliente» (ADR-0058 §3): only while the ticket has open escalations
 * (409 `REPLY_MARK_NOT_APPLICABLE` otherwise), it pauses the customer's SLA clocks when the reply is delivered, until the customer writes or the escalation
 * window closes. Absent is `false`. `cc` (ADR-0141 §3) is what the reply adds to and removes from the copy of an e-mail ticket, applied when the reply is delivered, and
 * `includeConversation` (§5) puts the ticket's public conversation under the reply; both are refused (409 `TICKET_HAS_NO_EMAIL_CONVERSATION`) on a ticket that is not
 * an e-mail one, and a reply without them is as before. `requestMissingFields` (ADR-0145 §8) puts under the text, in the e-mail only, the link where the customer completes
 * the required fields the ticket misses when the reply leaves: the same 409 on a ticket that is not an e-mail one, 409 `FIELD_REQUEST_LINK_UNAVAILABLE` on an installation
 * that cannot sign the link. The link is in no answer of the API.
 */
export const replyRequestSchema = z
  .strictObject({ ...textOrFiles, awaitCustomerReply: z.boolean().optional(), cc: replyCopyChangeSchema.optional(), includeConversation: z.boolean().optional(), requestMissingFields: z.boolean().optional() })
  .refine(hasTextOrFiles, { path: ['body'], error: 'validation.required' })
  .meta({ id: 'ReplyRequest' });
export type ReplyRequest = z.infer<typeof replyRequestSchema>;

/** What `POST /v1/tickets/:id/replies` and `…/resend` answer: the reply and when it leaves (the end of the undo window, or now). */
export const replyScheduledSchema = z.object({ id, sendAt: instant }).meta({ id: 'ReplyScheduled' });
export type ReplyScheduled = z.infer<typeof replyScheduledSchema>;

/** What `POST /v1/tickets/:id/replies/:messageId/cancel` answers (the undo, ADR-0008): the text of the cancelled reply, for its author to edit. */
export const replyCancelledSchema = z
  .object({
    id,
    body: z.string(),
    bodyFormat: messageBodyFormatSchema,
    /**
     * The files of the cancelled reply, pending again so that its author can send them with the edited text: the `attachment:<id>` references of
     * `body` point at them (ADR-0087). Optional in the contract so that clients built before keep compiling; the API always sends it.
     */
    attachments: z.array(attachmentSchema).optional(),
    /**
     * ADR-0141 §3: the copy changes and the conversation mark the cancelled reply carried, so that the composer restores them with the text; absent when it had none
     * (and from an API built before). The copy of the ticket is as it was: they were never applied.
     */
    cc: replyCopyChangeSchema.optional(),
    includeConversation: z.boolean().optional(),
    /** ADR-0145 §8: the cancelled reply asked for the missing fields; absent when it did not. Nobody was asked. */
    requestMissingFields: z.boolean().optional(),
  })
  .meta({ id: 'ReplyCancelled' });
export type ReplyCancelled = z.infer<typeof replyCancelledSchema>;
export type MessageCreated = z.infer<typeof messageCreatedSchema>;

/**
 * What `POST /v1/tickets/:id/messages` answers (ADR-0035): the id of the message and the id of the ticket that RECEIVED it. It is the ticket the customer
 * wrote on, unless it was CLOSED: then it is the follow-up that was opened for the message, or the last one of the chain that already existed, so that the
 * widget follows the conversation where it is. It says nothing else (not the number, not a status): the customer reads the ticket for that. A response
 * schema is an allowlist, so nothing else leaves.
 */
export const customerMessageCreatedSchema = z.object({ id, ticketId: id }).meta({ id: 'CustomerMessageCreated' });
export type CustomerMessageCreated = z.infer<typeof customerMessageCreatedSchema>;

/**
 * When the ticket last entered a SOLVED-category status (ADR-0107 §15: «Resuelta el 24 oct»), sent only while the customer reads it as SOLVED. Optional so that
 * clients built before keep compiling, and so that a client reading an older API (which never sends it) falls back to the label alone.
 */
const solvedAt = instant.optional();

/**
 * What the customer who owns a ticket reads (golden rules 2 and 7): the ticket and its PUBLIC messages, its subject in the customer's own
 * words and the CATEGORY of its status (ADR-0043: each client labels it; never the status's id or name, which are internal). No assignee,
 * team or counters, and no time of last activity, because each of them would tell the customer how many internal notes there are or when
 * one was added. A response schema is an allowlist: a key that is not declared is stripped on its way out, so adding one to the use case
 * never leaks it.
 */
export const customerTicketViewSchema = z
  .object({
    viewer: z.literal('CONTACT'),
    id,
    number: z.string(),
    createdAt: instant,
    subject: customerSubject,
    statusCategory,
    solvedAt,
    messages: z.array(
      z.object({
        id,
        author: z.enum(['CUSTOMER', 'SUPPORT']),
        /** The text of the message; for a `MARKDOWN` reply of an agent, its plain text (ADR-0087 §7), for clients that do not render markdown. */
        body: z.string(),
        /** `MARKDOWN` when the agent wrote it in the subset of ADR-0087; absent or `PLAIN` otherwise. Optional so that clients built before keep compiling. */
        bodyFormat: messageBodyFormatSchema.optional(),
        /** The markdown of a `MARKDOWN` reply (ADR-0087 §8, Phase 8d): its `attachment:<id>` references point at `attachments`. Absent for `PLAIN`. */
        markdown: z.string().optional(),
        createdAt: instant,
        /**
         * The files the customer may download (ADR-0049 §4), through `GET /v1/tickets/{id}/attachments/{attachmentId}`. Optional in the contract so that
         * clients built before files keep compiling; the API always sends it.
         */
        attachments: z.array(attachmentSchema).optional(),
        /** ADR-0194 §4: the files of a message of the customer that the antivirus holds back, which `attachments` leaves out; absent when there is none. */
        heldAttachments: z.array(customerHeldFileSchema).optional(),
      }),
    ),
    /**
     * ADR-0118 §10: the values of the fields visible to the customer and not hidden for the ticket's topic, the ones they may edit. Optional in the contract so that
     * clients built before keep reading the view; the API always sends it.
     */
    customFields: z.array(ticketCustomFieldValueSchema).optional(),
    /**
     * ADR-0118 §10: the fields the customer may edit (`PUT /v1/me/tickets/{id}/custom-fields`), in catalog order, empty ones included: the same fields `customFields`
     * holds values of. Whether the ticket takes edits now is the status's: not while SOLVED or CLOSED (409 `CUSTOM_FIELDS_NOT_EDITABLE`). Optional in the contract so
     * that clients built before keep reading the view; the API always sends it.
     */
    editableCustomFields: z.array(customerEditableCustomFieldSchema).optional(),
  })
  .meta({ id: 'CustomerTicketView' });
export type CustomerTicketView = z.infer<typeof customerTicketViewSchema>;

/**
 * What an agent that sees the ticket reads: its facts, the requester WITHOUT an address (golden rule 7: minimal personal data) and
 * every message with its visibility and author. Messages are the text people wrote: they are personal data, and only agents of the
 * product that sees the ticket get them.
 */
/**
 * ADR-0058 §4: one customer clock of a ticket, read at the instant of the request (a standing changes with time alone, so it is never stored). `state`: RUNNING,
 * PAUSED, MET, or STOPPED without being met (a ticket solved before its first response). `standing`: what the badge shows: ON_TIME, AT_RISK (a quarter or less of
 * the target left), BREACHED (also while paused), PAUSED, MET or STOPPED. `dueAt` only while it runs (in the past once breached); `breachedAt` once it breached;
 * `metAt` once met. Never the target or the minutes counted: an allowlist.
 */
export const ticketSlaClockSchema = z
  .object({
    state: z.enum(['RUNNING', 'PAUSED', 'MET', 'STOPPED']),
    standing: z.enum(['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED']),
    dueAt: instant.nullable(),
    breachedAt: instant.nullable(),
    metAt: instant.nullable(),
  })
  .meta({ id: 'TicketSlaClock' });
export type TicketSlaClock = z.infer<typeof ticketSlaClockSchema>;

/**
 * ADR-0058 §4: the two customer clocks of a ticket, the first response and the resolution. A ticket without clocks, or of a product whose SLA is off now, has
 * none. ADR-0135 §5: `firstResponse` is `null` for a ticket that has no first-response clock (its product does not measure it) or has it suspended: the badge
 * shows the resolution alone.
 */
export const ticketSlaSchema = z.object({ firstResponse: ticketSlaClockSchema.nullable(), resolution: ticketSlaClockSchema }).meta({ id: 'TicketSla' });
export type TicketSla = z.infer<typeof ticketSlaSchema>;

/**
 * ADR-0058 §4 with ADR-0060 §8.6, §8.8: the SLA of the agent's detail of a ticket: the two clocks and the SLA policy they kept, by id, with its name, or `null`
 * and `policyDeleted: true` when the product deleted it since (the clocks keep its targets: «Política eliminada»). The three are absent for clocks started before
 * the policies. Only the agent's detail carries it: a list row reads `TicketSla`, and no customer view ever has a policy.
 */
export const ticketSlaDetailSchema = ticketSlaSchema
  .extend({
    policyId: id.optional(),
    policyName: z.string().nullable().optional(),
    policyDeleted: z.boolean().optional(),
  })
  .meta({ id: 'TicketSlaDetail' });
export type TicketSlaDetail = z.infer<typeof ticketSlaDetailSchema>;

/**
 * ADR-0095 §5, §10: another ticket a ticket links to, by its number, which whoever reads this ticket sees («Movido a IBU-1042», «Dividido desde ABC-77»), and by
 * its id only for whoever also reads that ticket (ADR-0017): `null` for anyone else, whose link would answer 404. Nothing else of the other ticket.
 */
export const ticketLinkSchema = z.object({ number: z.string(), ticketId: id.nullable() }).meta({ id: 'TicketLink' });
export type TicketLink = z.infer<typeof ticketLinkSchema>;

/**
 * Where a ticket came from (ADR-0035 §2, §5; ADR-0095 §4; ADR-0115 §4): a follow-up of a closed ticket, a split of a message of another one, a move from another
 * product, or the ticket of an inactive product an e-mail answered, which opened this one in triage instead of joining it.
 */
export const ticketOriginLinkSchema = ticketLinkSchema.extend({ kind: z.enum(['FOLLOW_UP', 'SPLIT', 'MOVE', 'INACTIVE_PRODUCT_REPLY']) }).meta({ id: 'TicketOriginLink' });
export type TicketOriginLink = z.infer<typeof ticketOriginLinkSchema>;

/**
 * ADR-0147: the customer an internal request is about: the one of the ticket it was opened from, whose `contact` is the agent who opened it. Their name and company,
 * never their address (golden rule 7); `contactId` only for an agent with a role in the product of that ticket, who may open their page (ADR-0057), else `null`.
 */
export const ticketOriginCustomerSchema = z.object({ displayName: z.string(), companyId: id.nullable(), contactId: id.nullable() }).meta({ id: 'TicketOriginCustomer' });
export type TicketOriginCustomer = z.infer<typeof ticketOriginCustomerSchema>;

/** ADR-0095 §4: what a copied message copies («copiado de ABC-77»); `messageId` (the source message), like `ticketId`, only for whoever reads that ticket. */
export const copiedMessageLinkSchema = ticketLinkSchema.extend({ messageId: id.nullable() }).meta({ id: 'CopiedMessageLink' });
export type CopiedMessageLink = z.infer<typeof copiedMessageLinkSchema>;

export const agentTicketViewSchema = z
  .object({
    viewer: z.literal('AGENT'),
    id,
    number: z.string(),
    productId: id,
    ownerTeamId: id,
    assigneeId: id.nullable(),
    statusId: id,
    statusCategory,
    workflowVersion: z.number().int().min(1),
    priority,
    topicId: id.nullable(),
    source,
    ...importedSource,
    contact: z.object({
      contactId: id,
      displayName: z.string(),
      companyId: id.nullable(),
      /**
       * ADR-0061 §8: present only while a reply to the contact's current address bounced: when, and why. Never the address (the agents do not see it, ADR-0057), and it
       * never blocks a reply.
       */
      addressBounce: z.object({ bouncedAt: instant, code: replyBounceCodeSchema }).meta({ id: 'ContactAddressBounce' }).optional(),
    }),
    /** ADR-0147: on an `INTERNAL` ticket, who it is about; absent on any other, and when that customer is not found. `contact` is then the agent who opened it. */
    originCustomer: ticketOriginCustomerSchema.optional(),
    createdAt: instant,
    lastMessageAt: instant,
    messageCount: z.number().int().min(0),
    /** What the ticket is about, in the creator's words or the help desk's rewrite (ADR-0039), or `null`. Agents only: the customer view never carries it. */
    subject: subject.nullable(),
    /** The subject the ticket was opened with (ADR-0043), never rewritten: what the customer reads. The panel shows it when it differs from `subject`. */
    originalSubject: subject.nullable(),
    /** The first characters of the first customer message (ADR-0039). */
    excerpt,
    /**
     * Why and when the ticket was discarded (ADR-0024), `null` when it is not. A discarded ticket is in no workflow, so `statusId`,
     * `statusCategory` and `workflowVersion` above are the ones it had when it was discarded.
     */
    discard: z.object({ reason: discardReason, discardedAt: instant }).nullable(),
    /**
     * ADR-0191 §4: when the data of its person was erased. What is left are its figures: `contact` is nobody's, `subject` is `null`, the messages are empty and the ticket takes no change.
     * Absent for any other ticket.
     */
    erasedAt: instant.optional(),
    ...frozenMark,
    /** ADR-0035, ADR-0095 §5, §10: where the ticket came from, for a follow-up, a split or a move; absent for a ticket born on its own. Agents only. */
    origin: ticketOriginLinkSchema.optional(),
    /** ADR-0095 §5: of a ticket discarded as `MOVED`, the ticket the move opened in the other product («Movido a IBU-1042»); absent otherwise. */
    movedTo: ticketLinkSchema.optional(),
    /** Present (true) only when the ticket's mailbox is READ_ONLY (decision of 2026-10-12): replies are refused (409 `MAILBOX_READ_ONLY`), notes are not. */
    mailboxReadOnly: z.literal(true).optional(),
    /** Present (true) only when automation rules reached the limit of automatic field and note changes on this ticket (ADR-0085 §4). */
    reviewAutomationRules: z.literal(true).optional(),
    /**
     * Present (true) only for a specialist who reads the ticket through an escalation of their team (ADR-0055 §6): READ-ONLY (every write answers 404 to them, a reply
     * included: golden rule 1), and without the customer's address, like every agent view.
     */
    escalationAccess: z.literal(true).optional(),
    /**
     * Present (true) only for an agent of the product who reads the ticket without working it (ADR-0063 §1): outside its owner team and below `SUPERVISOR`. They change
     * its topic, priority and assignee; every other write answers 404 to them, as to a specialist, and they never reply to the customer (golden rule 1).
     */
    productAccess: z.literal(true).optional(),
    /**
     * Present (true) only for the CURRENT assignee who works the ticket only by being its assignee (ADR-0063 §7: outside its owner team and below `SUPERVISOR`), in place of
     * `productAccess`; a specialist keeps `escalationAccess` next to it. They add internal notes, upload attachments, transition (under every workflow condition) and split;
     * replying to the customer (golden rule 1), the subject, discarding and linking a company still answer 404. It goes as soon as the ticket is on somebody else.
     */
    assigneeAccess: z.literal(true).optional(),
    /**
     * Present (true) only for a VIEWER of the ticket's product (ADR-0121 §5), next to `productAccess` (or `escalationAccess`): they read the whole ticket and write
     * nothing of it (every write is refused, the triage writes of `productAccess` included), so the panel shows it read-only. Never next to `assigneeAccess`.
     */
    readOnlyAccess: z.literal(true).optional(),
    /** ADR-0086 §4: when true, the ticket never receives a satisfaction survey while the flag is on. Agents only. */
    satisfactionSurveySuppressed: z.boolean(),
    /** ADR-0091 §2: the tags of the ticket by id, in the order they were added (the panel names them from the product's catalog). Internal marks: agents only (§6). */
    tagIds: z.array(id).max(50),
    /** ADR-0173 §5: the bulletin of Shirase the ticket is linked to (`GET /v1/bulletins/:id`, for any agent), or `null`. Agents only. */
    bulletinId: id.nullable(),
    /** ADR-0116 §8: the product group the ticket entered through, `null` for a ticket that did not (and for the tickets before groups). Recorded, not shown. */
    groupId: id.nullable(),
    /** ADR-0116 §8: the label of the alias the customer chose, as it was when the ticket opened; `null` exactly when `groupId` is. Agents only. */
    aliasLabel: z.string().nullable(),
    /**
     * ADR-0118 §8, §10: where the ticket was opened and the customer's technical data, `null` for a ticket without it (e-mail, an import, the tickets before). Agents
     * only. Optional in the contract so that clients built before it keep reading the view (ADR-0016); the API always sends it.
     */
    systemContext: systemContextSchema.nullable().optional(),
    /**
     * ADR-0118 §3, §6: every custom field value of the ticket, the ones of archived fields and of fields hidden for its topic included (the panel shows them apart).
     * Agents only. Optional in the contract so that clients built before keep reading the view; the API always sends it.
     */
    customFields: z.array(ticketCustomFieldValueSchema).optional(),
    /**
     * ADR-0143 §4: the linked files of the ticket that are in no message (the ones given to a `FILE` field after opening, in it or taken out, expired ones too), so
     * the panel names them in the activity and the agent downloads them. Agents only; absent when there are none, and optional for the clients of before.
     */
    fieldAttachments: z.array(attachmentSchema).optional(),
    /** ADR-0058 §4: the SLA badge of the detail, with the policy of its clocks (ADR-0060 §8.6); absent without clocks or while the product's SLA is off. */
    sla: ticketSlaDetailSchema.optional(),
    messages: z.array(
      z.object({
        id,
        visibility: z.enum(['PUBLIC', 'INTERNAL']),
        /**
         * A contact or an agent by id, or (ADR-0078 §4) an author of a comment imported from another help desk who matched no agent here: only the name it showed
         * there, never an id, and never an actor. Clients tolerate the IMPORTED branch the way they tolerate new values. `AUTOMATION` (ADR-0085 §3): an internal
         * note a rule of the product left, by the rule's id; never a public message. `INTEGRATION` (ADR-0126 §3): the internal note an integration (Linear) left
         * to explain a change it could not apply, by its connection's id; never a public message.
         */
        author: z.discriminatedUnion('type', [z.object({ type: z.enum(['CONTACT', 'AGENT', 'AUTOMATION', 'INTEGRATION']), id }), z.object({ type: z.literal('IMPORTED'), displayName: z.string().min(1) })]),
        /** ADR-0110 §5: the agent who wrote this requester message of an internal request (its author is the requester contact); absent on every other message. */
        writtenByAgentId: id.optional(),
        /** ADR-0156 §11: the MCP client whose assistant wrote this internal note for the agent («vía Claude»); agents only, never in the customer's view. A reply's mark is inside `reply`. */
        viaMcpClient: z.enum(MCP_OAUTH_CLIENT_IDS).optional(),
        /**
         * The name of a customer who wrote the message without being the ticket's contact: ADR-0125 §1, on a copy an internal request took of another ticket's
         * customer; ADR-0048 §4, a person in copy whose e-mail joined the thread. Never their address or phone (as ADR-0055 §6); absent on every other message.
         */
        authorName: z.string().optional(),
        /** ADR-0095 §4: present only on a copy a move or a split made, naming what it copies («copiado de ABC-77»). Never in the customer's view. */
        copiedFrom: copiedMessageLinkSchema.optional(),
        /** ADR-0035 §5, ADR-0095 §10: present only on a customer message that was split into another ticket («Dividido a IBU-1043»), in this or another product. */
        splitTo: ticketLinkSchema.optional(),
        body: z.string(),
        bodyFormat: messageBodyFormatSchema,
        createdAt: instant,
        /** The delivery of an agent's reply to the customer (ADR-0008, ADR-0048 §9), with the signature it leaves with; `null` for any other message. */
        reply: replyDeliverySchema.nullable(),
        /** Its files (ADR-0049), with what the scanner said; those of a note are as internal as the note. */
        attachments: z.array(attachmentSchema),
        /**
         * What the e-mail channel knows of a customer's e-mail (ADR-0048); `null` for every other message, an agent's e-mail note and a reply included. Optional
         * in the contract so that clients built before the e-mail channel keep reading the view; the API always sends it.
         */
        email: messageEmailSchema.nullable().optional(),
        /**
         * ADR-0108 §4, §5: where the links of a PLAIN body stand (an e-mail, an imported comment), in body order; empty for every other message and one received
         * before them, whose addresses stay visible (§6). Optional in the contract so that clients built before keep reading the view; the API always sends it.
         */
        links: z.array(messageLinkSchema).optional(),
        /**
         * ADR-0137 §5: where the data tables of a PLAIN body stand (an e-mail's), in body order; empty for every other message and one received before them, which
         * the panel draws as it always did. Optional in the contract so that clients built before keep reading the view; the API always sends it.
         */
        tables: z.array(messageTableSchema).optional(),
      }),
    ),
  })
  .meta({ id: 'AgentTicketView' });
export type AgentTicketView = z.infer<typeof agentTicketViewSchema>;

/**
 * `POST /v1/tickets/:id/discard` (ADR-0024): why a ticket is discarded, one of three words. Mandatory, and no free text next to it: the audit
 * trail keeps the reason, and a note somebody types is text the trail does not keep. STRICT.
 */
export const discardTicketRequestSchema = z.strictObject({ reason: discardRequestReason }).meta({ id: 'DiscardTicketRequest' });
export type DiscardTicketRequest = z.infer<typeof discardTicketRequestSchema>;

/** Why and when the ticket was discarded. Restoring answers a `TicketTransition`: the status it went back to. */
export const ticketDiscardSchema = z.object({ reason: discardReason, discardedAt: instant }).meta({ id: 'TicketDiscard' });
export type TicketDiscard = z.infer<typeof ticketDiscardSchema>;

/** ADR-0095 §2: how long the reason of a move may be, in characters (code points of the NFC form, as the domain counts them). */
export const MAX_PRODUCT_MOVE_REASON = 2000;
/** ADR-0095 §4, ADR-0125 §1: how many internal notes of the origin a move or an internal request carries at most. */
export const MAX_MOVED_NOTES = 50;

/**
 * ADR-0095 §4, ADR-0125 §1: the internal notes of the origin a new ticket takes, at most 50 ids, each named once (UUID text is case insensitive: the same id in
 * another case is the same note). Whether each is an agent's note of the origin is the API's to say.
 */
export const copiedNoteIdsSchema = z
  .array(id)
  .max(MAX_MOVED_NOTES)
  .superRefine((noteIds, ctx) => {
    const seen = new Set<string>();
    noteIds.forEach((noteId, index) => {
      const key = noteId.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [index], message: 'validation.duplicate' });
      seen.add(key);
    });
  });

/**
 * `POST /v1/tickets/:id/product-move` (ADR-0095 §9): the product the ticket goes to, why (an internal note of the agent in both tickets, trimmed, 1 to 2000
 * characters), optionally an active topic of the destination, the internal notes of the origin it takes (at most 50, each once; none by default) and the
 * `version` of the origin the agent saw. STRICT: the destination's team, status and number are never the caller's to choose.
 */
export const moveTicketToProductRequestSchema = z
  .strictObject({
    productId: id,
    reason: z.string().trim().normalize('NFC').min(1).max(MAX_PRODUCT_MOVE_REASON),
    topicId: id.optional(),
    noteIds: copiedNoteIdsSchema.optional(),
    expectedVersion: z.number().int().min(0).optional(),
  })
  .meta({ id: 'MoveTicketToProductRequest' });
export type MoveTicketToProductRequest = z.infer<typeof moveTicketToProductRequestSchema>;

/**
 * `POST /v1/tickets/:id/messages/:messageId/split` (ADR-0035 §5, ADR-0095 §10): no body, or `{}`, splits into the ticket's own product. `productId` names
 * the product the new ticket opens in; another product than the ticket's needs `reason` (an internal note of the agent in both tickets, trimmed, 1 to 2000
 * characters), which the split checks since only it knows the ticket's product, and may name an active `topicId` of it. STRICT: additive and optional.
 */
export const splitTicketRequestSchema = z
  .strictObject({
    productId: id.optional(),
    topicId: id.optional(),
    reason: z.string().trim().normalize('NFC').min(1).max(MAX_PRODUCT_MOVE_REASON).optional(),
  })
  .meta({ id: 'SplitTicketRequest' })
  .optional();
export type SplitTicketRequest = z.infer<typeof splitTicketRequestSchema>;

/** The answer of a move (and of its repetition): the origin, discarded as MOVED, and the ticket of the destination with its number there. */
export const ticketMovedToProductSchema = z.object({ fromTicketId: id, toTicketId: id, number: z.string() }).meta({ id: 'TicketMovedToProduct' });
export type TicketMovedToProduct = z.infer<typeof ticketMovedToProductSchema>;

/**
 * `POST /v1/tickets/:id/transitions` (docs/04 "Cambiar estado"): the status the ticket is asked to move to, by id: golden rule 5 (a name
 * is whatever an admin typed; a category is not a status). Whether it may is the workflow of the version the ticket runs on: its edge,
 * its conditions and its validators. STRICT: nothing else rides along.
 */
export const transitionTicketRequestSchema = z
  .strictObject({
    statusId: id,
    /** ADR-0110 §3: resolve (a SOLVED or CLOSED category) even though the ticket has open dependencies on other products. Without it, such a move is refused. */
    confirmOpenDependencies: z.boolean().optional(),
  })
  .meta({ id: 'TransitionTicketRequest' });
export type TransitionTicketRequest = z.infer<typeof transitionTicketRequestSchema>;

/** One dependency still open when a resolving move was asked for (ADR-0110 §3-§4): the dependent ticket by id, its number and its product, nothing else. */
export const openTicketDependencySchema = z.object({ ticketId: id, number: z.string(), productId: id }).meta({ id: 'OpenTicketDependency' });
export type OpenTicketDependency = z.infer<typeof openTicketDependencySchema>;

/** 409 `TICKET_HAS_OPEN_DEPENDENCIES` (ADR-0110 §3): the move would resolve a ticket with open dependencies; nothing changed. Ask again with the confirmation. */
export const ticketHasOpenDependenciesProblemSchema = problemDetailsSchema
  .extend({ code: z.literal('TICKET_HAS_OPEN_DEPENDENCIES'), openDependencies: z.array(openTicketDependencySchema).min(1) })
  .meta({ id: 'TicketHasOpenDependenciesProblem' });
export type TicketHasOpenDependenciesProblem = z.infer<typeof ticketHasOpenDependenciesProblemSchema>;

/** Where the ticket is after a transition (or after a restore): the status and its category. */
export const ticketTransitionSchema = z.object({ statusId: id, statusCategory }).meta({ id: 'TicketTransition' });
export type TicketTransition = z.infer<typeof ticketTransitionSchema>;

/**
 * `PUT /v1/tickets/:id/subject` (ADR-0039): the help desk rewrites what the ticket is about, or clears it with an explicit `null`. STRICT: nothing else rides along. The change is
 * internal: the customer's view of the ticket does not carry a subject (golden rule 2).
 */
export const changeTicketSubjectRequestSchema = z.strictObject({ subject: subject.nullable() }).meta({ id: 'ChangeTicketSubjectRequest' });

/** `PUT /v1/tickets/:id/satisfaction-survey-suppressed` (ADR-0086 §4): the owner help desk marks whether the ticket may receive a satisfaction survey. STRICT. */
export const setTicketSatisfactionSurveySuppressedRequestSchema = z.strictObject({ suppressed: z.boolean() }).meta({ id: 'SetTicketSatisfactionSurveySuppressedRequest' });
export type SetTicketSatisfactionSurveySuppressedRequest = z.infer<typeof setTicketSatisfactionSurveySuppressedRequestSchema>;

/**
 * `PUT /v1/tickets/:id/priority` (A7): the help desk sets how urgent the ticket is. One of the fixed priorities of ADR-0020 (a ticket always has one: there is no `null`). STRICT:
 * the rank the sort uses is the system's, derived from the priority, and nothing else rides along.
 */
export const changeTicketPriorityRequestSchema = z.strictObject({ priority }).meta({ id: 'ChangeTicketPriorityRequest' });
export type ChangeTicketPriorityRequest = z.infer<typeof changeTicketPriorityRequestSchema>;

/**
 * `PUT /v1/tickets/:id/topic` (ADR-0042, docs/04 `ChangeTicketTopic`): the owner team puts a topic of the product's tree on the ticket (any node, a root or a subtopic). A ticket may
 * open without a topic, but a change never takes it out (product decision, 2026-10-09): `null` is refused. STRICT: the product is the ticket's.
 */
export const changeTicketTopicRequestSchema = z.strictObject({ topicId: z.uuid() }).meta({ id: 'ChangeTicketTopicRequest' });
export type ChangeTicketTopicRequest = z.infer<typeof changeTicketTopicRequestSchema>;

/** `PUT /v1/tickets/:id/bulletin` (ADR-0173 §5): the bulletin of Shirase the ticket is linked to, one at most, or `null` to take the link away. STRICT. */
export const changeTicketBulletinRequestSchema = z.strictObject({ bulletinId: id.nullable() }).meta({ id: 'ChangeTicketBulletinRequest' });
export type ChangeTicketBulletinRequest = z.infer<typeof changeTicketBulletinRequestSchema>;
export type ChangeTicketSubjectRequest = z.infer<typeof changeTicketSubjectRequestSchema>;

/**
 * `POST /v1/tickets/:id/tags` (ADR-0091 §2, docs/04 `ChangeTicketTags`): the tags of the product's catalog to add to the ticket and the ones to remove, by id. A change, never the
 * whole set, so that two agents tagging at once never undo each other. Both lists are required and either may be empty; at most 50 each, the tags a ticket keeps. STRICT: the
 * product is the ticket's.
 */
export const changeTicketTagsRequestSchema = z.strictObject({ add: z.array(id).max(50), remove: z.array(id).max(50) }).meta({ id: 'ChangeTicketTagsRequest' });
export type ChangeTicketTagsRequest = z.infer<typeof changeTicketTagsRequestSchema>;

/** What `POST /v1/tickets/:id/tags` answers: the tags the ticket has after the change, by id, in the order they were added. */
export const ticketTagsSchema = z.object({ tagIds: z.array(id).max(50) }).meta({ id: 'TicketTags' });
export type TicketTags = z.infer<typeof ticketTagsSchema>;

/**
 * `PUT /v1/tickets/:id/customer-company` (ADR-0041): a PRODUCT_ADMIN links the customer of a ticket to a company, or unlinks them with `null`, from the ticket. The customer is the one of
 * the ticket (the body never names a contact: it is personal data), and the company snapshot of this ticket follows. `includeOtherOpenTickets` also updates the snapshot of the other open
 * tickets of that customer in the product (never a solved, closed or discarded one); it only makes sense with a company, and unlinking never touches another ticket. STRICT.
 */
export const linkTicketCustomerCompanyRequestSchema = z
  .strictObject({ companyId: id.nullable(), includeOtherOpenTickets: z.boolean().optional() }).meta({ id: 'LinkTicketCustomerCompanyRequest' });
export type LinkTicketCustomerCompanyRequest = z.infer<typeof linkTicketCustomerCompanyRequestSchema>;

/**
 * `GET /v1/tickets/:id/customer-open-tickets` (ADR-0041): how many OTHER open tickets the customer of this one has in the product, among the ones the agent may see. A count and nothing
 * else: the tickets themselves are listed with the filters of `GET /v1/tickets`. Open is a status category other than SOLVED and CLOSED, and not discarded.
 */
export const customerOpenTicketsSchema = z.object({ count: z.number().int().min(0) }).meta({ id: 'CustomerOpenTickets' });
export type CustomerOpenTickets = z.infer<typeof customerOpenTicketsSchema>;

/**
 * One participant of a ticket's e-mail conversation (ADR-0127 §1), as the help desk reads it: its address and, when it is a contact the product knows, who (`contactId` and
 * `displayName`, together or neither). PERSONAL DATA: only ever inside `TicketParticipants.participants`. `awaitingFirstReply` (ADR-0141 §5) is `true` for a participant an
 * agent added that no delivered reply has gone to yet, and ABSENT otherwise: the composer offers «Incluir la conversación» for it.
 */
export const ticketParticipantSchema = z
  .object({ address: z.string().min(1).max(320), contactId: id.optional(), displayName: z.string().optional(), awaitingFirstReply: z.literal(true).optional() })
  .meta({ id: 'TicketParticipant' });
export type TicketParticipant = z.infer<typeof ticketParticipantSchema>;

/**
 * `GET /v1/tickets/:id/participants` (ADR-0127 §4): how many people every reply to the customer goes in copy to (the ticket's contact, the reply's `To`, is not counted)
 * and, ONLY for the members of the ticket's owner help desk team (ADR-0057 §3), who, in the order they arrived, at most 50. For any other agent who reads the ticket
 * `participants` is ABSENT, never empty: the addresses do not travel. A ticket that is not an e-mail one answers `count: 0` (with `participants: []` for the help desk).
 */
export const ticketParticipantsSchema = z
  .object({ count: z.number().int().min(0), participants: z.array(ticketParticipantSchema).max(50).optional() })
  .meta({ id: 'TicketParticipants' });
export type TicketParticipants = z.infer<typeof ticketParticipantsSchema>;

/**
 * `PATCH /v1/tickets/:id/participants` (ADR-0141 §8): the addresses to add to the copy of an e-mail ticket and the ones to remove, never the whole copy. Adding one that is there
 * and removing one that is not change nothing. STRICT: the contact of the ticket is its «To» and is never named here.
 */
export const changeTicketParticipantsRequestSchema = z.strictObject(participantChange).meta({ id: 'ChangeTicketParticipantsRequest' });
export type ChangeTicketParticipantsRequest = z.infer<typeof changeTicketParticipantsRequestSchema>;

/**
 * `PUT /v1/tickets/:id/assignee` (docs/04 "Tomar / asignar ticket", ADR-0063 §3): the agent the ticket goes to (any active agent of its product, the one who asks
 * included), or `null` to leave it without an assignee. Only the agent: the owner team of a ticket never changes (ADR-0025), and the status is moved by a
 * transition, not by an assignment.
 */
export const assignTicketRequestSchema = z.strictObject({ agentId: id.nullable() }).meta({ id: 'AssignTicketRequest' });
export type AssignTicketRequest = z.infer<typeof assignTicketRequestSchema>;

/** Who the ticket is assigned to now: `null` once it was left without an assignee (ADR-0063 §3). */
export const ticketAssignmentSchema = z.object({ assigneeId: id.nullable() }).meta({ id: 'TicketAssignment' });
export type TicketAssignment = z.infer<typeof ticketAssignmentSchema>;

/** The most distinct values one filter of the list takes: a few teams, topics or agents to combine, never a way around paging. */
export const MAX_LIST_FILTER_VALUES = 20;

/**
 * A filter of the list that takes one value or several. Several come as the parameter repeated (`?priority=HIGH&priority=URGENT`): what a query string parser
 * reads as a list, and what OpenAPI means by a query array (`style: form`, `explode: true`). One value (`?priority=HIGH`) is still a value, so a client of
 * before keeps working (ADR-0016). It is answered as a list without repeats, of 1 to `MAX_LIST_FILTER_VALUES` values. A value with commas is one value,
 * and refused as such: commas are not a separator. In the document it is an array of the value. UUID text is case insensitive, so an id repeated in another
 * case is the same value (the first spelling stays), counted once as the API counts it.
 */
const oneOrMany = <T extends z.ZodType>(value: T) =>
  z.preprocess((raw: unknown): unknown[] => (Array.isArray(raw) ? withoutRepeats(raw as unknown[]) : [raw]), z.array(value).min(1).max(MAX_LIST_FILTER_VALUES));

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ADR-0118 §10, Q9: one clause of the filter by custom field value, `<fieldId>:<op>:<value>`: the field by id, the operator and the value (up to 100 characters, a
 * colon in it is part of it). `is` for a SELECT (an option value) or a CHECKBOX (`true`, `false`); `includes` for a MULTI_SELECT (repeat the clause, one option
 * each: any of them); `gte` and `lte` for a NUMBER or a DATE (`YYYY-MM-DD`). The API checks the operator and the value against the field's type in the product.
 */
const customFieldFilterClause = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}:(is|includes|gte|lte):.{1,100}$/)
  .describe('`<fieldId>:<op>:<value>`, op one of is, includes, gte, lte');

/** The values in the order given, each once: two UUID texts that differ only in case are one value. */
function withoutRepeats(values: readonly unknown[]): unknown[] {
  const seen = new Map<unknown, unknown>();
  for (const value of values) {
    const key = typeof value === 'string' && UUID_SHAPE.test(value) ? value.toLowerCase() : value;
    if (!seen.has(key)) seen.set(key, value);
  }
  return [...seen.values()];
}

/** ADR-0128 §4: an instant of a date range of the list, with its offset; the use case also refuses an end at or before the start. */
const listInstant = z.iso.datetime({ offset: true }).optional();

/**
 * The filters of `GET /v1/tickets` (docs/04 "Consultas"): the personal inbox (`assignee=me`), the queue nobody has taken
 * (`assignee=unassigned`), the queue of a team, the tickets of a status category. They only take tickets away from what the agent may
 * see, which the API decides. `ownerTeamId`, `statusCategory`, `assignee`, `priority`, `source`, `topicId`, `tagId` and `companyTagId` take several values each (`oneOrMany`): a ticket matches one of
 * the values of a filter (OR) and every filter given (AND). A query string is text, so `limit` is read as a number; a page is 1 to 100 tickets (25 when it is not
 * given). The order is `sort` (newest first by default) and `cursor` is whatever the previous page answered as `nextCursor`, for the same sort. STRICT: a parameter
 * nobody declared is refused, not ignored.
 */
export const listTicketsQuerySchema = z.strictObject({
  productId: id.optional(),
  ownerTeamId: oneOrMany(id).optional(),
  statusCategory: oneOrMany(statusCategory).optional(),
  /**
   * ADR-0064 §5: one status, a column of the board; of a discarded ticket, the status it had. With `statusCategory` too, the status must be of one of those categories in
   * `productId` (which is then needed to tell): otherwise 422 `INVALID_TICKET_QUERY` naming `statusId`. Alone it only takes tickets away.
   */
  statusId: id.optional(),
  /** Agents (`me` is the agent who asks) and `unassigned` (nobody), mixed at will: the tickets of any of them. */
  assignee: oneOrMany(z.union([id, z.literal('me'), z.literal('unassigned')])).optional(),
  /**
   * The order of the list. `newest` (the default) and `oldest` are by creation; `priority` is URGENT, HIGH, NORMAL, LOW and the newest first within each; `triage` is the order of
   * the inbox of the panel: URGENT to LOW and, within each priority, the nearest due instant of a running SLA clock first (a breached one is due in the past, so it comes first;
   * ADR-0058 §4), then the tickets without a running clock with the one that has WAITED LONGEST first (the oldest last activity), the id breaking a tie; `due` (ADR-0074 §1) is the
   * nearest due instant of a running SLA clock first whatever the priority, the tickets without one last, the id breaking a tie. A message or a change of
   * the clocks moves a ticket, so the position of a ticket under `triage` can change between two pages. Each
   * sort has cursors of its own: a `cursor` from one sort is refused under another (422 `INVALID_TICKET_QUERY`). `priority` and `triage` follow values that change (a change of priority; a message moves the last activity), so a ticket that changes while somebody pages can come again in a later page or be skipped: the pages of those sorts are not a snapshot, and a client shows a ticket once by its id. `newest` and `oldest` follow the creation, which never changes.
   *
   * ADR-0161 §5, §9, the order of a column of the inbox: `subject` (its text, without telling letter case or accents apart, by the rules of Spanish), `status` (the order of
   * the columns of the board: the category and, within it, the name, the archived ones last), `assignee` (the name), `lastMessage` (the instant) and `customField` (the value of `sortCustomFieldId`: the number, the date, the
   * text or the place of the option in its list). They, and `priority` and `due` when `direction` is given, put the tickets without a value last in BOTH directions, and
   * a tie goes on in the order of `triage`. Without `direction`, `priority` and `due` are what they always were.
   */
  sort: z.enum(['newest', 'oldest', 'priority', 'triage', 'due', 'subject', 'status', 'assignee', 'lastMessage', 'customField']).optional(),
  /**
   * ADR-0161 §9: `asc` (the default of the orders of a column) or `desc`. `asc` is URGENT first for `priority`, the nearest due first for `due`, A to Z, the first status of the
   * board, the oldest message, and the smallest value. Only for the orders of a column: with `newest`, `oldest` or `triage`, or without `sort`, it is a 422 naming `direction`.
   */
  direction: z.enum(['asc', 'desc']).optional(),
  /** ADR-0161 §9: the custom field `sort=customField` orders by, of the product of `productId` (required then). A 422 names it when it is missing, unknown, or given with another order. */
  sortCustomFieldId: id.optional(),
  /** The exact number people use (`IBU-1042`, in capitals): at most one ticket, if the agent may see it. */
  number: z.string().regex(/^[A-Z]{2,5}-[1-9][0-9]{0,14}$/).optional(),
  /**
   * ADR-0078 §5: the number an imported ticket had in Zendesk (`12345`, digits only): at most one ticket, imported from Zendesk, if the agent may see it. A parameter of its own,
   * so it never meets a Tasuke number (a prefix of letters) nor free text.
   */
  zendeskNumber: z.string().regex(/^[1-9][0-9]{0,18}$/).optional(),
  priority: oneOrMany(priority).optional(),
  /** Where the tickets came from (`WEB`: the widget, `EMAIL`, `API`, `INTERNAL`: an internal request, ADR-0110): any of these sources. Optional: a client that does not send it lists as before. */
  source: oneOrMany(source).optional(),
  topicId: oneOrMany(id).optional(),
  /**
   * ADR-0042: what the filter by topic takes. `topic` (the default) lists the tickets of those topics alone; `subtree` also the tickets of every topic under each of them (its subtopics, archived
   * ones included). It needs a `topicId` (422 `INVALID_TICKET_QUERY` naming `topicScope` otherwise).
   */
  topicScope: z.enum(['topic', 'subtree']).optional(),
  /**
   * The history of a company and of a customer (ADR-0032, updated): the tickets whose snapshot has that company, and the tickets of that customer, among the ones the agent may see. A
   * customer is an id the agent already has from a ticket (`contact.contactId`); there is no way to look one up by name or address. Both only take tickets away, in every product the scope reaches.
   */
  companyId: id.optional(),
  contactId: id.optional(),
  /**
   * ADR-0091 §4: the tickets that have any of these tags of their own (`tagId`), and the tickets whose company has any of these tags in the ticket's product
   * (`companyTagId`), by id. Each takes several values like the other filters; they only take tickets away and never order the list. The company's tags are a
   * reflection of the company that follows a change of its tags a moment late (the outbox relay).
   */
  tagId: oneOrMany(id).optional(),
  companyTagId: oneOrMany(id).optional(),
  /** ADR-0173 §5: the tickets linked to this bulletin of Shirase, of every product the agent sees, or `none`: the ones linked to no bulletin. */
  bulletinId: z.union([id, z.literal('none')]).optional(),
  /**
   * `true` lists the discarded tickets instead of the ones in a workflow (ADR-0024: they are not in the normal list), with the same visibility rules. Each item says why and
   * when it was discarded (`discard`). `false` is the normal list. A query string is text, so it is the word.
   */
  discarded: z.enum(['true', 'false']).optional(),
  /**
   * ADR-0058 §4, «Vencidos»: `true` lists only the tickets with a customer clock breached at the instant of the request (a running clock past its due instant, or a paused one
   * that breached; never a met one). `false` is no filter. Optional: a client that does not send it lists as before.
   */
  breached: z.enum(['true', 'false']).optional(),
  /**
   * ADR-0074 §1, «SLA en riesgo o vencido»: `true` lists only the tickets with a customer clock at risk (running with a quarter of its target or less left) or breached at the
   * instant of the request. A clock enters it when its at-risk notice runs (ADR-0058 §5, within seconds). `false` is no filter. Optional: a client that does not send it lists as before.
   */
  slaAtRisk: z.enum(['true', 'false']).optional(),
  /**
   * ADR-0159 §6, «En riesgo»: `true` lists only the tickets with a customer clock at risk and none breached at the instant of the request, so it never lists a ticket
   * `breached` lists. `false` is no filter. Optional: a client that does not send it lists as before.
   */
  slaAtRiskOnly: z.enum(['true', 'false']).optional(),
  /**
   * ADR-0128 §4: only the tickets created at or after this instant: an ISO 8601 date and time with its offset (`2026-12-01T03:00:00Z`); a date alone names no instant and is
   * refused. Optional: a client that does not send it lists as before.
   */
  createdFrom: listInstant,
  /** ADR-0128 §4: only the tickets created before this instant (excluded); after `createdFrom` when both are given. */
  createdTo: listInstant,
  /** ADR-0128 §4: only the tickets that entered a SOLVED-category status for the last time at or after this instant; a ticket reopened since then is not solved. */
  solvedFrom: listInstant,
  /** ADR-0128 §4: only the tickets that entered a SOLVED-category status for the last time before this instant (excluded); after `solvedFrom` when both are given. */
  solvedTo: listInstant,
  /**
   * ADR-0074 §1: only the tickets in the status that holds this sync role in their product, found by role and never by name (`PENDING_COMMUNICATION`: «Pendientes de comunicar»;
   * `INFORMATION_REQUESTED`, ADR-0125 §4: «Información solicitada»). Optional: a client that does not send it lists as before.
   */
  syncRole: z.enum(['INTERNAL_REVIEW', 'PENDING_COMMUNICATION', 'REOPEN', 'INFORMATION_REQUESTED']).optional(),
  /**
   * ADR-0118 §10, Q9: the tickets whose custom field values match EVERY clause (`customFieldFilterClause`), on fields of `productId`, which is then required (422
   * `CUSTOM_FIELD_FILTER_NEEDS_PRODUCT`), except when every clause names an organization field (ADR-0120 §8): then it applies over every product the agent sees. A field
   * the product (or, without one, the organization) lacks, a TEXT field, an operator its type does not take or a value of another type is 422 `INVALID_TICKET_QUERY`
   * naming `customField`. Optional: a client that does not send it lists as before.
   */
  customField: oneOrMany(customFieldFilterClause).optional(),
  /** ADR-0118 §10: the fields (by id) whose values each row carries in `customFields`, for the columns of the inbox. Without it a row carries none. */
  customFieldColumn: oneOrMany(id).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(200).optional(),
}); // no component of its own: the document expands the properties of a query schema into the parameters of the operation
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;

/**
 * What an agent reads of a ticket in a list (golden rule 7): its facts and the requester WITHOUT an address, which the API does not even
 * read for a list. A discarded ticket and one in triage are not listed (a discarded one has no category and is counted apart, ADR-0024).
 */
export const ticketListItemSchema = z
  .object({
    id,
    number: z.string(),
    productId: id,
    ownerTeamId: id,
    assigneeId: id.nullable(),
    statusId: id,
    statusCategory,
    priority,
    topicId: id.nullable(),
    source,
    ...importedSource,
    contact: z.object({ contactId: id, displayName: z.string(), companyId: id.nullable() }),
    /** ADR-0147: on an `INTERNAL` ticket, who it is about; absent on any other, and when that customer is not found. `contact` is then the agent who opened it. */
    originCustomer: ticketOriginCustomerSchema.optional(),
    createdAt: instant,
    lastMessageAt: instant,
    messageCount: z.number().int().min(0),
    /** What the ticket is about (ADR-0039), or `null`. */
    subject: subject.nullable(),
    /** The first characters of the first customer message (ADR-0039): what a list shows when there is no subject. */
    excerpt,
    /**
     * Why and when the ticket was discarded (ADR-0024), `null` for a ticket in a workflow. Only `discarded=true` lists discarded tickets; `statusId` and `statusCategory` are then
     * the ones the ticket had when it was discarded, as in the agent view.
     */
    discard: z.object({ reason: discardReason, discardedAt: instant }).nullable(),
    /** ADR-0058 §4: the SLA badge of the row; absent without clocks or while the product's SLA is off. */
    sla: ticketSlaSchema.optional(),
    /**
     * ADR-0064 §5: the version of the workflow the ticket is in, whose edges say which statuses it can move to (the same version the agent view carries). `null` for a
     * discarded ticket, which is in no workflow.
     */
    workflowVersion: z.number().int().min(1).nullable(),
    /** ADR-0091 §4: the ticket's own tags, by id (names come from the product's catalog). Internal: never in a customer contract. */
    tagIds: z.array(id).max(50),
    /** ADR-0091 §4: the tags of the ticket's company in its product, by id, shown apart from the ticket's own; empty without a company. */
    companyTagIds: z.array(id).max(50),
    /** ADR-0118 §10: the ticket's values of the fields asked as columns (`customFieldColumn`), in the ticket's order; absent when no column was asked. Agents only. */
    customFields: z.array(ticketCustomFieldValueSchema).optional(),
    /** ADR-0191 §4: as in the agent view: when the data of its person was erased; absent for any other ticket. */
    erasedAt: instant.optional(),
    ...frozenMark,
  })
  .meta({ id: 'TicketListItem' });
export type TicketListItem = z.infer<typeof ticketListItemSchema>;

/** One page of `GET /v1/tickets`: the tickets, newest first, and where the next page begins (`null` when this one was the last). */
export const ticketListSchema = z.object({ items: z.array(ticketListItemSchema), nextCursor: z.string().nullable() }).meta({ id: 'TicketList' });
export type TicketList = z.infer<typeof ticketListSchema>;

/** The most statuses one request of `GET /v1/tickets/status-counts` counts (ADR-0064 §5): a board has a column per status of one product. */
export const MAX_COUNTED_STATUSES = 50;
const UUID_TEXT = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

/**
 * The query of `GET /v1/tickets/status-counts` (ADR-0064 §5): the filters of `GET /v1/tickets` without its page (`cursor`, `sort`, `limit`), with the product REQUIRED (a board
 * is of one product) and, instead of one `statusId`, `statusIds`: the statuses to count, as ids separated by commas (no spaces, at most 50). Without it every status of the
 * product is counted, archived ones included. STRICT, like the list.
 */
export const ticketStatusCountsQuerySchema = listTicketsQuerySchema
  .omit({ cursor: true, sort: true, direction: true, sortCustomFieldId: true, limit: true, statusId: true, customFieldColumn: true })
  .extend({
    productId: id,
    statusIds: z.string().regex(new RegExp(`^${UUID_TEXT}(,${UUID_TEXT}){0,${MAX_COUNTED_STATUSES - 1}}$`)).optional(),
  }); // no component of its own, as the list's query
export type TicketStatusCountsQuery = z.infer<typeof ticketStatusCountsQuerySchema>;

/** The total of one status (ADR-0064 §5): at most the cap (1000); `capped` says the count reached it, so there may be more. */
export const ticketStatusCountSchema = z.object({ statusId: id, count: z.number().int().min(0), capped: z.boolean() }).meta({ id: 'TicketStatusCount' });
export type TicketStatusCount = z.infer<typeof ticketStatusCountSchema>;

/** The answer of `GET /v1/tickets/status-counts`: a capped count per status, and no data of any ticket. */
export const ticketStatusCountsSchema = z.object({ counts: z.array(ticketStatusCountSchema) }).meta({ id: 'TicketStatusCounts' });
export type TicketStatusCounts = z.infer<typeof ticketStatusCountsSchema>;

/** The query of `GET /v1/tickets/topic-counts` (ADR-0170 §4): the tickets of one product created in a period, `createdTo` excluded, with the instants of the list. STRICT. */
export const ticketTopicCountsQuerySchema = z.strictObject({ productId: id, createdFrom: listInstant.unwrap(), createdTo: listInstant.unwrap() });
export type TicketTopicCountsQuery = z.infer<typeof ticketTopicCountsQuerySchema>;

/** The total of one topic, not of the ones it contains; `null` is the tickets without a topic. At most the cap (1000), as the counts by status. */
export const ticketTopicCountSchema = z.object({ topicId: id.nullable(), count: z.number().int().min(1), capped: z.boolean() }).meta({ id: 'TicketTopicCount' });
export type TicketTopicCount = z.infer<typeof ticketTopicCountSchema>;

/** The answer of `GET /v1/tickets/topic-counts`: the topics that have tickets in the period, the most first, and no data of any ticket. */
export const ticketTopicCountsSchema = z.object({ counts: z.array(ticketTopicCountSchema) }).meta({ id: 'TicketTopicCounts' });
export type TicketTopicCounts = z.infer<typeof ticketTopicCountsSchema>;

/**
 * The query of `GET /v1/me/tickets` (ADR-0035 section 6, "mis tickets"): the size of a page and where it starts, and nothing else. The filters are the agents' and are
 * not parameters of this route (the product and the contact are the token's, and a status category would reveal what the customer's view hides: conflict C14), so, as
 * the agents' query, it is STRICT: a parameter nobody declared is refused, not ignored. It shares the definitions of `limit` and `cursor` with the agents' list.
 */
export const listMyTicketsQuerySchema = z.strictObject({ limit: listTicketsQuerySchema.shape.limit, cursor: listTicketsQuerySchema.shape.cursor }); // no component of its own, as the agents' query
export type ListMyTicketsQuery = z.infer<typeof listMyTicketsQuerySchema>;

/**
 * Where a ticket came from when it was born from another one (ADR-0035), as the customer is told: the kind and the ticket, by id. Not the message a split copied: the
 * customer needs to know which conversation a ticket continues, nothing more.
 */
const customerOrigin = z.object({ kind: z.enum(['FOLLOW_UP', 'SPLIT', 'MOVE']), ticketId: id }); // MOVE: opened by moving that ticket to another product (ADR-0095 §4)

/**
 * What a customer reads of a ticket in their list (ADR-0035 section 6): ADR-0034 section 6 without the messages. The id, the number and when it was opened, where it
 * came from, its subject in the customer's words and the category of its status (ADR-0043). No assignee, team, counters or time of last activity: each would tell them
 * how many internal notes there are or when one was added. A response schema is an allowlist, so a key that is not declared never leaves.
 */
export const customerTicketListItemSchema = z
  .object({
    id,
    number: z.string(),
    createdAt: instant,
    origin: customerOrigin.nullable(),
    subject: customerSubject,
    statusCategory,
    solvedAt,
    /** ADR-0116 §8-§9: the label of the alias the customer chose, on a ticket that entered through a group (as the ticket stored it); absent on every other ticket. */
    aliasLabel: z.string().optional(),
  })
  .meta({ id: 'CustomerTicketListItem' });
export type CustomerTicketListItem = z.infer<typeof customerTicketListItemSchema>;

/**
 * One page of `GET /v1/me/tickets` (ADR-0035 section 6): the tickets of the customer in the product of their token, newest first, and where the next page begins (`null`
 * when this one was the last). A shape of its own on a route of its own, so that `TicketList` and `GET /v1/tickets` stay what they were (ADR-0016).
 */
export const customerTicketListSchema = z.object({ items: z.array(customerTicketListItemSchema), nextCursor: z.string().nullable() }).meta({ id: 'CustomerTicketList' });
export type CustomerTicketList = z.infer<typeof customerTicketListSchema>;

/** `GET /v1/tickets/:id`: the customer's view or the agent's, told apart by `viewer`. */
export const ticketViewSchema = z.discriminatedUnion('viewer', [customerTicketViewSchema, agentTicketViewSchema]).meta({ id: 'TicketView' });
export type TicketView = z.infer<typeof ticketViewSchema>;
