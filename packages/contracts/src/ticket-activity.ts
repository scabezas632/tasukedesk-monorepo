import { z } from 'zod';
import { MCP_OAUTH_CLIENT_IDS } from './mcp-client-ids.js';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';
import { surveySkipReasonSchema } from './satisfaction-events.js';
import { satisfactionScaleSchema } from './satisfaction-survey-settings.js';
import { bounceCodeSchema, importedExternalNumberSchema, importSystemSchema, customFieldsChangeOriginSchema, ticketCustomFieldChangeSchema } from './ticketing-events.js';

const id = z.uuid();
const instant = z.iso.datetime();
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
const priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);

/**
 * Who did it: the kind of actor and its id. `null` for the system (the scheduler, a fixed behavior), which has no id of its own; an automation is the id of its
 * rule (ADR-0085 §5); an integration (ADR-0126 §3: only Linear today) is the id of its connection, and the panel shows it by the integration's name. Never a
 * name or an address: the panel resolves the names (ADR-0067 §4). `viaMcpClient` (ADR-0156 §11): the AI assistant an agent acted through, on any fact.
 */
const activityActorSchema = z.object({ type: z.enum(['AGENT', 'CONTACT', 'SERVICE', 'AUTOMATION', 'INTEGRATION', 'SYSTEM']), id: id.nullable(), viaMcpClient: z.enum(MCP_OAUTH_CLIENT_IDS).optional() }).meta({ id: 'TicketActivityActor' });

/** What every line of the history carries: the event it comes from (`id`, stable across pages), when it happened and who did it. */
const fact = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.object({ id, type: z.literal(type), occurredAt: instant, actor: activityActorSchema, ...shape });

/** The facts of an escalation name it and the team of its current leg ("la derivación a {equipo}", ADR-0067 §2): it has no number nor title. */
const escalation = { escalationId: id, teamId: id };

/** An internal request of the ticket (ADR-0110): the ticket it opened in another product, and that product. */
const internalRequest = { dependentTicketId: id, dependentProductId: id };

/** ADR-0154 §2: on the dependent ticket of an internal request, the ticket it was opened from (and its product): ids only, the panel names the number. */
const originTicket = { originTicketId: id, originProductId: id };

/** The mark of a customer clock: which one, and its target in business minutes when the event carried it. */
const slaMark = { clock: z.enum(['FIRST_RESPONSE', 'RESOLUTION']), targetMinutes: z.number().int().min(1).nullable() };

/**
 * One fact of a ticket's history (ADR-0067 §2-§3), discriminated by `type`. Ids, codes and closed sets only (golden rules 2 and 7): never the customer's address or
 * phone, never a word of a message, a note, a subject, a reason or a notice that was sent. Messages and notes are not facts: they are the conversation. Clients must
 * tolerate types they do not know (ADR-0016: `/v1` only grows).
 */
export const ticketActivityEntrySchema = z
  .discriminatedUnion('type', [
    /** The ticket was opened: by which channel and for which contact (by id); `originKind`/`originTicketId` when it was born from another one (ADR-0035). */
    fact('TICKET_OPENED', { source: z.enum(['WEB', 'EMAIL', 'API', 'INTERNAL']), contactId: id, originKind: z.enum(['FOLLOW_UP', 'SPLIT', 'MOVE', 'INACTIVE_PRODUCT_REPLY']).nullable(), originTicketId: id.nullable() }),
    /** On the original ticket: a message of it was split into `newTicketId` (ADR-0035). */
    fact('TICKET_SPLIT', { newTicketId: id, messageId: id }),
    /** ADR-0095 §8: on the origin, «Movido a XYZ-12»: the ticket the move opened and its product, by id (the page's `ticketNumbers` names its number). */
    fact('TICKET_MOVED_TO_PRODUCT', { toTicketId: id, toProductId: id }),
    /** ADR-0095 §8: on the new ticket, «Movido desde ABC-77»: the ticket it was moved from and its product, by id. */
    fact('TICKET_MOVED_FROM_PRODUCT', { fromTicketId: id, fromProductId: id }),
    /** A move of the workflow, or the reopening by a customer message (actor SYSTEM): the two statuses by id and their categories. */
    fact('STATUS_CHANGED', {
      fromStatusId: id,
      toStatusId: id,
      fromCategory: statusCategory,
      toCategory: statusCategory,
      /** ADR-0110 §3: «resuelto con solicitudes abiertas», present only when the move resolved it with open dependencies after the confirmation. */
      openDependencyTicketIds: z.array(id).min(1).optional(),
    }),
    fact('TICKET_ASSIGNED', { fromAgentId: id.nullable(), toAgentId: id }),
    fact('TICKET_UNASSIGNED', { fromAgentId: id }),
    fact('PRIORITY_CHANGED', { from: priority, to: priority }),
    /** The subject is text a person wrote: the fact says it changed, never what it says (ADR-0039). */
    fact('SUBJECT_CHANGED', {}),
    fact('COMPANY_CHANGED', { fromCompanyId: id.nullable(), toCompanyId: id.nullable() }),
    fact('TOPIC_CHANGED', { fromTopicId: id.nullable(), toTopicId: id }),
    /** ADR-0173 §5: the ticket was linked to a bulletin of Shirase (in place of the one it had, if any), or it no longer is. By id: whoever reads the bulletin finds it there. */
    fact('BULLETIN_LINKED', { bulletinId: id }),
    fact('BULLETIN_UNLINKED', { bulletinId: id }),
    /** ADR-0091 §7: tags entered or left the ticket, by id (at most the 50 a ticket keeps); the panel shows each with its current name, archived ones marked. */
    fact('TAGS_CHANGED', { addedTagIds: z.array(id).max(50), removedTagIds: z.array(id).max(50) }),
    /**
     * ADR-0118 §3: custom field values entered, changed or left the ticket: each field by id and key (the panel names it with its current label) with the value
     * before and after and a SELECT's label snapshot. Values a person wrote or chose: only the agents read the history (golden rule 7).
     */
    fact('CUSTOM_FIELDS_CHANGED', {
      changes: z.array(ticketCustomFieldChangeSchema.meta({ id: 'TicketCustomFieldChange' })).min(1).max(40),
      /** ADR-0145 §7: present only when it was done from the link of a request. The actor is the ticket's contact, though whoever has the e-mail may have used it. */
      origin: customFieldsChangeOriginSchema.optional(),
    }),
    /** ADR-0024: why, by a closed set, and the status it was in (none for a ticket discarded from triage). */
    fact('TICKET_DISCARDED', { reason: z.enum(['SPAM', 'AUTOMATED', 'NOT_SUPPORT', 'MOVED']), previousStatusId: id.nullable() }),
    fact('TICKET_RESTORED', { statusId: id }),
    /** ADR-0142 §6: the ticket took the current version of its product's workflow (actor SYSTEM): the two version numbers, `toVersion` always the higher. A status change of the pass is its own STATUS_CHANGED line. */
    fact('WORKFLOW_VERSION_CHANGED', { fromVersion: z.number().int().min(1), toVersion: z.number().int().min(1) }),
    /** ADR-0018: the triage team gave the ticket a product, the help desk that owns it and its first status. */
    fact('TICKET_TRIAGED', { productId: id, ownerTeamId: id, statusId: id }),
    fact('ESCALATION_OPENED', escalation),
    fact('ESCALATION_TAKEN', { ...escalation, agentId: id, previousAgentId: id.nullable().optional() }),
    /** ADR-0071 §4: the actor chose who holds it: `agentId` the new taker, `previousAgentId` the one it had (`null`: nobody). */
    fact('ESCALATION_ASSIGNED', { ...escalation, agentId: id, previousAgentId: id.nullable() }),
    fact('ESCALATION_INFORMATION_REQUESTED', { ...escalation, requestId: id }),
    fact('ESCALATION_INFORMATION_PROVIDED', { ...escalation, requestId: id }),
    /** `teamId` is the team it went to; `fromTeamId` the one it left. */
    fact('ESCALATION_REDIRECTED', { ...escalation, fromTeamId: id }),
    fact('ESCALATION_RESOLVED', escalation),
    fact('ESCALATION_RETURNED', escalation),
    /**
     * The escalation went back to the queue of its team, untaken, from the agent who had it (`agentId`): released by `releasedBy` (ADR-0071 §9), or by the
     * system when that agent was deactivated (ADR-0065, `null`).
     */
    fact('ESCALATION_RELEASED', { ...escalation, agentId: id, releasedBy: id.nullable() }),
    /** ADR-0066: the ticket was linked to (or unlinked from) an open escalation. Only on the ticket itself; the escalation's past is on its own page. */
    fact('TICKET_LINKED', escalation),
    fact('TICKET_UNLINKED', escalation),
    /** The acknowledgement of ADR-0050 and the escalation notice of ADR-0053 reached the customer: the type is the template; never its text nor the address. */
    fact('ACKNOWLEDGEMENT_SENT', {}),
    fact('ESCALATION_NOTICE_SENT', {}),
    /** ADR-0085 §3: the notice of a rule (`ruleId`) reached the customer; never its text nor the address. */
    fact('AUTOMATION_NOTICE_SENT', { ruleId: id }),
    /** ADR-0035: the notice to the sender of an e-mail ticket discarded as NOT_SUPPORT; never its text nor the address. */
    fact('NOT_SUPPORT_NOTICE_SENT', {}),
    /** ADR-0058 §5: a customer clock entered its last quarter or reached its target. `targetMinutes`: that target in business minutes, `null` when the mark predates it. */
    fact('SLA_AT_RISK', slaMark),
    fact('SLA_BREACHED', slaMark),
    /** ADR-0061: a reply that was sent bounced: the message by id and the bounce code, never the address nor the report. */
    fact('REPLY_BOUNCED', { messageId: id, reason: bounceCodeSchema }),
    /** ADR-0072 §9: the retention of `count` files of the ticket ran out and they were deleted by the system; never their names. */
    fact('ATTACHMENTS_EXPIRED', { count: z.number().int().min(1) }),
    /**
     * ADR-0157 §6: an agent obtained the file `attachmentId` through an MCP client (the actor carries `viaMcpClient`), «obtuvo el adjunto «{archivo}» vía {cliente}».
     * `fileName` is the name the file had then, as text an assistant reads: the one name the history keeps, because it is the one that left the help desk.
     */
    fact('ATTACHMENT_OBTAINED', { attachmentId: id, fileName: z.string().min(1).max(255) }),
    /** ADR-0141 §7: an agent added `addedCount` people to the copy of the ticket and removed `removedCount`; how many, never who (the history is read by people who do not see the addresses). */
    fact('PARTICIPANTS_CHANGED', { addedCount: z.number().int().min(0).max(50), removedCount: z.number().int().min(0).max(50) }),
    /** ADR-0076 §1: the ticket was related with (or unrelated from) `relatedTicketId`; the fact is on both tickets, each naming the other. */
    fact('TICKET_RELATED', { relatedTicketId: id }),
    fact('TICKET_UNRELATED', { relatedTicketId: id }),
    /** ADR-0078 §2: the ticket was brought from another help desk with its history («Importado desde Zendesk #12345»): which one, and the number it had there. */
    fact('TICKET_IMPORTED', { importedFrom: importSystemSchema, externalNumber: importedExternalNumberSchema }),
    /**
     * ADR-0110: on the origin ticket, an internal request to another product was opened, or the ticket it opened (`dependentTicketId`, in `dependentProductId`)
     * was resolved or reopened. Ids only: the panel names the product and links to the request; nothing of the other ticket's content.
     */
    fact('INTERNAL_REQUEST_OPENED', internalRequest),
    fact('INTERNAL_REQUEST_RESOLVED', internalRequest),
    fact('INTERNAL_REQUEST_REOPENED', internalRequest),
    /**
     * ADR-0154 §2: on the dependent ticket, the ticket the request was opened from was solved, closed or discarded, or (REOPENED) was reopened or restored after
     * it had ended. Ids only; the actor is the system.
     */
    fact('ORIGIN_TICKET_RESOLVED', originTicket),
    fact('ORIGIN_TICKET_CLOSED', originTicket),
    fact('ORIGIN_TICKET_DISCARDED', originTicket),
    fact('ORIGIN_TICKET_REOPENED', originTicket),
    fact('SATISFACTION_SURVEY_SENT', { surveyId: id, resolutionCycle: z.number().int().positive(), assigneeId: id.nullable() }),
    fact('SATISFACTION_SURVEY_SKIPPED', { resolutionCycle: z.number().int().positive(), reason: surveySkipReasonSchema }),
    fact('SATISFACTION_RATED', {
      surveyId: id,
      resolutionCycle: z.number().int().positive(),
      rating: z.number().int(),
      scale: satisfactionScaleSchema,
      reasonTexts: z.array(z.string()),
      comment: z.string().nullable(),
    }),
  ])
  .meta({ id: 'TicketActivityEntry' });
export type TicketActivityEntry = z.infer<typeof ticketActivityEntrySchema>;
export type TicketActivityType = TicketActivityEntry['type'];

/** Every type of fact the history tells, in the order of the union. */
export const TICKET_ACTIVITY_TYPES: readonly TicketActivityType[] = Object.freeze(ticketActivityEntrySchema.options.map((member) => member.shape.type.value));

/**
 * ADR-0095 §5, §8: the number of a ticket an entry of the page links to («Movido a XYZ-12», «Movido desde ABC-77», «Dividido desde ABC-77»), read when the page is
 * read: events carry ids only. Whoever reads the history sees the number even when they cannot open that ticket (ADR-0017: it answers 404 to them).
 */
export const ticketActivityTicketNumberSchema = z.object({ ticketId: id, number: z.string() }).meta({ id: 'TicketActivityTicketNumber' });
export type TicketActivityTicketNumber = z.infer<typeof ticketActivityTicketNumberSchema>;

/**
 * A page of `GET /v1/tickets/:id/activity` (ADR-0067 §7): newest first, `occurredAt` then the event id; `nextCursor` is opaque and `null` on the last page.
 * `ticketNumbers`: the numbers of the tickets its moves and splits name (ADR-0095); optional so that clients built before keep compiling, the API always sends it.
 */
export const ticketActivityPageSchema = z
  .object({ items: z.array(ticketActivityEntrySchema), nextCursor: z.string().nullable(), ticketNumbers: z.array(ticketActivityTicketNumberSchema).optional() })
  .meta({ id: 'TicketActivityPage' });
export type TicketActivityPage = z.infer<typeof ticketActivityPageSchema>;

/** The page of the history. STRICT: a parameter nobody declared is refused. */
export const listTicketActivityQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListTicketActivityQuery = z.infer<typeof listTicketActivityQuerySchema>;
