import { z } from 'zod';
import { MAX_MARKDOWN_MESSAGE_BODY } from './message-markdown.js';
import { deliveryStatusSchema, messageBodyFormatSchema } from './tickets.js';

const id = z.uuid();
const instant = z.iso.datetime();

/** ADR-0076 §3: a common reply goes to at most this many tickets, the one it is sent from included. */
export const MAX_COMMON_REPLY_TICKETS = 200;

/** ADR-0087 §1: the same limit as what an agent writes in any message, measured on the stored markdown. */
const MAX_BODY = MAX_MARKDOWN_MESSAGE_BODY;

/**
 * ADR-0076 §3: the tickets a common reply is for: a ticket and the tickets related with it DIRECTLY, the tickets linked to an escalation, or, of those linked to a bulletin
 * (ADR-0173 §5), the ones of the product of `ticketId`: a bulletin may have tickets of several products, and each answers its own. The files are uploaded to the `ticketId` of the
 * group, or to the origin ticket of the escalation (`POST /v1/tickets/:id/attachments`).
 */
export const commonReplyGroupSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('RELATED'), ticketId: id }),
    z.strictObject({ kind: z.literal('ESCALATION'), escalationId: id }),
    z.strictObject({ kind: z.literal('BULLETIN'), bulletinId: id, ticketId: id }),
  ])
  .meta({ id: 'CommonReplyGroup' });
export type CommonReplyGroup = z.infer<typeof commonReplyGroupSchema>;

/**
 * `POST /v1/common-replies` (ADR-0076 §4): the group, EXACTLY the tickets that get the reply (a subset of the group, at most 200, each once), the text and the
 * files (pending uploads of the author on the origin ticket, at most 18 MB together by default). PUBLIC only (golden rule 2). STRICT: nothing else is taken;
 * each ticket's reply leaves to that ticket's customer alone, never in copy (golden rule 7).
 *
 * The text is markdown of the closed subset of `@tasuke/contracts/message-markdown` (ADR-0087 §1-§3), always: there is no format to choose. Its limit is on the
 * markdown. It is checked when the common reply is sent, never first when each ticket's reply is written: the API refuses one outside the subset with 422
 * `INVALID_MESSAGE_MARKDOWN` naming `body` and the rule it broke (`reason`). An `attachment:<id>` reference names a file of `attachmentIds` only
 * (`ATTACHMENT_NOT_LISTED`), and an inline image `![alt](attachment:<id>)` needs its text (`IMAGE_ALT_REQUIRED`) and must be a raster image a browser draws (`ATTACHMENT_NOT_INLINE_IMAGE`). Each ticket's
 * reply gets the same text with every reference rewritten to that ticket's own copy of the file.
 */
export const sendCommonReplyRequestSchema = z
  .strictObject({
    group: commonReplyGroupSchema,
    ticketIds: z.array(id).min(1).max(MAX_COMMON_REPLY_TICKETS),
    body: z.string().max(MAX_BODY),
    attachmentIds: z.array(id).max(100).optional(),
  })
  .refine((value) => value.body.trim() !== '' || (value.attachmentIds?.length ?? 0) > 0, { path: ['body'], error: 'validation.required' })
  .meta({ id: 'SendCommonReplyRequest' });
export type SendCommonReplyRequest = z.infer<typeof sendCommonReplyRequestSchema>;

/** What `POST /v1/common-replies` answers: the record, to follow with `GET /v1/common-replies/:id`. */
export const commonReplySentSchema = z.object({ id }).meta({ id: 'CommonReplySent' });
export type CommonReplySent = z.infer<typeof commonReplySentSchema>;

/**
 * - `PREPARING`: the replies are being written, and wait; none leaves before every one is ready (decision of 2026-10-21).
 * - `RELEASED`: they all leave at `sendAt`, the end of the one undo window.
 * - `CANCELLED`: the author undid it; no reply of it leaves any more, and each ticket's outcome settles shortly after.
 * - `FAILED`: it could not be prepared in time (decision of 2026-10-21): no reply of it was sent, each prepared one is cancelled, and it can be sent again.
 */
export const commonReplyStatusSchema = z.enum(['PREPARING', 'RELEASED', 'CANCELLED', 'FAILED']).meta({ id: 'CommonReplyStatus' });

/**
 * What became of one ticket: `PENDING` (not processed yet), `PREPARED` (its reply was written; see `deliveryStatus`), `SKIPPED` (left out: `code` is the error
 * code that refused it, such as `REPLY_NOT_ALLOWED`), `CANCELLED` (by the undo or the failure, with or without a reply), or, for a reply the undo found no
 * longer waiting: `SENT` (it had left), `FAILED` (its delivery had failed) or `MISSING` (it is gone). After an undo a reply stays `PREPARED` until its outcome
 * settles; `deliveryStatus` (`SENDING`: «enviándose») is the live state of the ticket's reply, when one was written.
 */
export const commonReplyTicketSchema = z
  .object({
    ticketId: id,
    status: z.enum(['PENDING', 'PREPARED', 'SKIPPED', 'CANCELLED', 'SENT', 'FAILED', 'MISSING']),
    messageId: id.nullable(),
    code: z.string().regex(/^[A-Z][A-Z0-9_]*$/).max(100).nullable(),
    deliveryStatus: deliveryStatusSchema.nullable(),
  })
  .meta({ id: 'CommonReplyTicket' });
export type CommonReplyTicket = z.infer<typeof commonReplyTicketSchema>;

/**
 * `GET /v1/common-replies/:id` and what the undo answers: the progress and the result per ticket, and when every reply leaves (`sendAt`, once released). For the
 * help desk that sent it; the text is the author's own words, for the undo to give back.
 */
export const commonReplySchema = z
  .object({
    id,
    status: commonReplyStatusSchema,
    group: commonReplyGroupSchema,
    authorId: id,
    body: z.string(),
    /** `MARKDOWN` for what was sent through the API; `PLAIN` for a common reply stored before ADR-0087, whose text is to be read as it is (never as markdown). */
    bodyFormat: messageBodyFormatSchema,
    attachmentIds: z.array(id),
    requestedAt: instant,
    sendAt: instant.nullable(),
    tickets: z.array(commonReplyTicketSchema),
  })
  .meta({ id: 'CommonReply' });
export type CommonReply = z.infer<typeof commonReplySchema>;
