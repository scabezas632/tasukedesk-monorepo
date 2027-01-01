import { z } from 'zod';
import { frozenMark } from './frozen-data.js';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
/**
 * The texts of an escalation as the domain keeps them: trimmed and in NFC, 1 to 1000 characters for a reason (the escalation's, a redirect's, a return's) and
 * 1 to 5000 for the rest. PERSONAL DATA (a person typed them, and may name the customer): only the help desk, the target team and the product's supervisors read
 * them, never a customer (golden rule 2). The domain checks them again (it owns the rule) and answers 422 `INVALID_ESCALATION_DATA` naming the field.
 */
const reason = z.string().trim().normalize('NFC').min(1).max(1000);
const text = z.string().trim().normalize('NFC').min(1).max(5000);

/** The states of an escalation (docs/03): open in the first three, terminal in the last two. */
export const escalationStateSchema = z.enum(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']).meta({ id: 'EscalationState' });
export type EscalationStateName = z.infer<typeof escalationStateSchema>;

/**
 * `POST /v1/tickets/:id/escalations` (ADR-0055 §1, §8): the owner help desk escalates the ticket to a team of level 2 or more of its product, with a reason and a
 * summary. STRICT: the product and the help desk are the ticket's, so nothing else rides along.
 */
export const escalateTicketRequestSchema = z.strictObject({ teamId: id, reason, summary: text }).meta({ id: 'EscalateTicketRequest' });
export type EscalateTicketRequest = z.infer<typeof escalateTicketRequestSchema>;

export const escalationCreatedSchema = z.object({ escalationId: id }).meta({ id: 'EscalationCreated' });
export type EscalationCreated = z.infer<typeof escalationCreatedSchema>;

/** What a command on an escalation answers: the escalation and the state it is in now. */
export const escalationChangeSchema = z.object({ escalationId: id, state: escalationStateSchema }).meta({ id: 'EscalationChange' });
export type EscalationChange = z.infer<typeof escalationChangeSchema>;

/** `POST /v1/escalations/:id/request-information` (ADR-0055 §4): the question of the target team, to the help desk and never to the customer. */
export const requestEscalationInformationRequestSchema = z.strictObject({ question: text }).meta({ id: 'RequestEscalationInformationRequest' });
export type RequestEscalationInformationRequest = z.infer<typeof requestEscalationInformationRequestSchema>;
export const escalationInformationRequestedSchema = z.object({ escalationId: id, state: escalationStateSchema, requestId: id }).meta({ id: 'EscalationInformationRequested' });
export type EscalationInformationRequested = z.infer<typeof escalationInformationRequestedSchema>;

/** `POST /v1/escalations/:id/provide-information` (ADR-0055 §4, `ProvideEscalationInformation`): the help desk's answer. */
export const provideEscalationInformationRequestSchema = z.strictObject({ answer: text }).meta({ id: 'ProvideEscalationInformationRequest' });
export type ProvideEscalationInformationRequest = z.infer<typeof provideEscalationInformationRequestSchema>;

/** `POST /v1/escalations/:id/resolve`: the resolution note is required (docs/03). */
export const resolveEscalationRequestSchema = z.strictObject({ resolution: text }).meta({ id: 'ResolveEscalationRequest' });
export type ResolveEscalationRequest = z.infer<typeof resolveEscalationRequestSchema>;

/** `POST /v1/escalations/:id/return` (ADR-0055 §2): why it goes back to the help desk. */
export const returnEscalationRequestSchema = z.strictObject({ reason }).meta({ id: 'ReturnEscalationRequest' });
export type ReturnEscalationRequest = z.infer<typeof returnEscalationRequestSchema>;

/** `POST /v1/escalations/:id/redirect` (ADR-0004, ADR-0055 §3): another team of level 2 or more of the product, and why. */
export const redirectEscalationRequestSchema = z.strictObject({ teamId: id, reason }).meta({ id: 'RedirectEscalationRequest' });
export type RedirectEscalationRequest = z.infer<typeof redirectEscalationRequestSchema>;

/** `PUT /v1/escalations/:id/assignee` (ADR-0071 §2, §8): the agent who holds the escalation from now on, an active member of the team it is at. */
export const assignEscalationRequestSchema = z.strictObject({ agentId: id }).meta({ id: 'AssignEscalationRequest' });
export type AssignEscalationRequest = z.infer<typeof assignEscalationRequestSchema>;

/** `POST /v1/escalations/:id/notes` (ADR-0055 §6). */
export const escalationNoteRequestSchema = z.strictObject({ body: text }).meta({ id: 'EscalationNoteRequest' });
export type EscalationNoteRequest = z.infer<typeof escalationNoteRequestSchema>;
export const escalationNoteCreatedSchema = z.object({ escalationId: id, noteId: id }).meta({ id: 'EscalationNoteCreated' });
export type EscalationNoteCreated = z.infer<typeof escalationNoteCreatedSchema>;

/**
 * `POST /v1/escalations/:id/tickets` (ADR-0066 §6): the help desk that owns a ticket links it to an open escalation of its product. STRICT: the ticket is the
 * only input; the product and the help desk are the escalation's.
 */
export const linkEscalationTicketRequestSchema = z.strictObject({ ticketId: id }).meta({ id: 'LinkEscalationTicketRequest' });
export type LinkEscalationTicketRequest = z.infer<typeof linkEscalationTicketRequestSchema>;

/** What a link answers: `linked` is `false` when the ticket was linked already and nothing changed (idempotent). */
export const escalationTicketLinkedSchema = z.object({ escalationId: id, ticketId: id, linked: z.boolean() }).meta({ id: 'EscalationTicketLinked' });
export type EscalationTicketLinked = z.infer<typeof escalationTicketLinkedSchema>;

/** `DELETE /v1/escalations/:id/tickets/:ticketId` (ADR-0066 §5): `unlinked` is `false` when the ticket was not linked and nothing changed (idempotent). */
export const escalationTicketUnlinkedSchema = z.object({ escalationId: id, ticketId: id, unlinked: z.boolean() }).meta({ id: 'EscalationTicketUnlinked' });
export type EscalationTicketUnlinked = z.infer<typeof escalationTicketUnlinkedSchema>;

/** One stretch of the escalation at one team (ADR-0019): the team, the level it had when the leg started, why it was redirected there (`null` for the first) and who took it. */
const escalationLegSchema = z
  .object({ teamId: id, level: z.number().int().min(2), startedAt: instant, reason: z.string().nullable(), takenBy: id.nullable(), takenAt: instant.nullable() })
  .meta({ id: 'EscalationLeg' });

/**
 * What a list of escalations shows of each of its tickets, so that a queue needs no read per ticket: the number, what it is about (the subject, or the excerpt
 * of the first customer message when it has none, ADR-0039) and the priority. PERSONAL DATA (the subject and excerpt): read by those who read the escalation,
 * who read its tickets too (ADR-0055 §6). Never the contact.
 *
 * ADR-0076 §3: the category of its status (`null` while it has none: discarded, or in triage) and whether it was `discarded`, so that «Responder a todos los
 * tickets» offers a SOLVED one unchecked and a CLOSED or discarded one without a checkbox. Optional on the wire only so that a client built before them still
 * reads a row.
 *
 * ADR-0155: the ticket's topic (`null`: none) and its tags, by id, which the table and the Kanban of the escalations name from the product's directory. Ids only:
 * internal marks, never shown to a customer (ADR-0091 §6). Optional on the wire for the same reason.
 */
export const escalationTicketSchema = z
  .object({
    id,
    number: z.string(),
    subject: z.string().nullable(),
    excerpt: z.string(),
    priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']),
    statusCategory: z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']).nullable().optional(),
    discarded: z.boolean().optional(),
    topicId: id.nullable().optional(),
    tagIds: z.array(id).optional(),
    ...frozenMark,
  })
  .meta({ id: 'EscalationTicket' });
export type EscalationTicket = z.infer<typeof escalationTicketSchema>;

/**
 * One level clock of the current leg (ADR-0058 §6), as it stands when read: `state` is the clock's (`RUNNING`, `PAUSED`, `STOPPED`); `standing` is what a badge
 * shows (`ON_TIME`, `AT_RISK` with less than a quarter left, `BREACHED`, `PAUSED`, `MET`, `STOPPED`). `dueAt` only while it runs; `breachedAt` once breached;
 * `metAt` once met.
 */
export const escalationSlaClockSchema = z
  .object({
    state: z.enum(['RUNNING', 'PAUSED', 'STOPPED']),
    standing: z.enum(['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED']),
    dueAt: instant.optional(),
    breachedAt: instant.optional(),
    metAt: instant.optional(),
  })
  .meta({ id: 'EscalationSlaClock' });
export type EscalationSlaClock = z.infer<typeof escalationSlaClockSchema>;

/**
 * The level SLA of the current leg (ADR-0058 §6): the time to take it (`PENDING → IN_PROGRESS`) and the time to resolve it (`→ RESOLVED`), with the SLA policy its
 * clocks kept (ADR-0060 §8.6, §8.8): its id and name, or a `null` name and `policyDeleted: true` once the product deleted it («Política eliminada»: the clocks keep its
 * targets). The three are absent for clocks started before the policies. Agents only: no customer view has an escalation. ADR-0136 §5: `take` is `null` for a leg
 * that has no take clock (its team does not measure it) or has it suspended: the badge shows the time to resolve alone.
 */
export const escalationSlaSchema = z
  .object({
    take: escalationSlaClockSchema.nullable(),
    resolve: escalationSlaClockSchema,
    policyId: id.optional(),
    policyName: z.string().nullable().optional(),
    policyDeleted: z.boolean().optional(),
  })
  .meta({ id: 'EscalationSla' });
export type EscalationSla = z.infer<typeof escalationSlaSchema>;

/**
 * A row of a list of escalations: ids and facts of the current leg and what a queue shows of its tickets, never a text of the escalation (they are read one
 * escalation at a time). `legStartedAt` is when the current leg began: the opening, or the last redirect. `tickets` follows `ticketIds`.
 */
export const escalationSummarySchema = z
  .object({
    id,
    productId: id,
    ticketIds: z.array(id),
    ownerTeamId: id,
    state: escalationStateSchema,
    teamId: id,
    level: z.number().int().min(2),
    takerId: id.nullable(),
    redirectCount: z.number().int().min(0).max(2),
    openedAt: instant,
    legStartedAt: instant,
    tickets: z.array(escalationTicketSchema),
    /**
     * The level SLA of the current leg (ADR-0058 §6), computed when read; `null` when it has no clocks (the product's SLA is off, or was off when the escalation
     * was opened: ADR-0059 §1). Optional on the wire only so that a client built before it still reads a row.
     */
    sla: escalationSlaSchema.nullable().optional(),
    /**
     * When it closed (resolved or returned), `null` while it is open (ADR-0062 §3). Never the closing text: that is read one escalation at a time. Optional on
     * the wire only so that a client built before it still reads a row.
     */
    closedAt: instant.nullable().optional(),
  })
  .meta({ id: 'EscalationSummary' });
export type EscalationSummary = z.infer<typeof escalationSummarySchema>;

/** `GET /v1/tickets/:id/escalations`: the escalations of the ticket the caller may read, oldest first. */
export const ticketEscalationListSchema = z.object({ items: z.array(escalationSummarySchema) }).meta({ id: 'TicketEscalationList' });
export type TicketEscalationList = z.infer<typeof ticketEscalationListSchema>;

/** The five states, then the two groups of them a filter may name: `open` (`PENDING`, `IN_PROGRESS`, `AWAITING_INFORMATION`) and `closed` (`RESOLVED`, `RETURNED`). */
const queueStateFilter = z.enum(['open', 'closed', 'PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
/** The same, and `all` (every state, the default of «Mis derivaciones»). */
const myStateFilter = z.enum(['all', 'open', 'closed', 'PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
/** ADR-0129 §6: a queue is of a team, or of the product (every team the agent reads in it): one of the two, and the product named when there is no team. */
const needsTeamOrProduct = { path: ['productId'], error: 'validation.required' };
const hasTeamOrProduct = (query: { readonly teamId?: string | undefined; readonly productId?: string | undefined }): boolean => query.teamId !== undefined || query.productId !== undefined;

/** ADR-0134 §1: `me`, only the escalations the agent holds on their current leg (assigned and not taken, or taken); the only value. */
const queueAssigneeFilter = z.enum(['me']);
/**
 * ADR-0161 §8: `breached`, only the escalations with a clock of the current leg past its due instant at the instant of the request (running, or paused after it breached);
 * `slaAtRiskOnly`, only those with a running clock with a quarter of its target or less left and none breached, so the two never list the same one. A met or stopped
 * clock, a time to take the team does not measure, a closed escalation and a product with its SLA off never count. `false` is no filter. As in `GET /v1/tickets`.
 */
const slaFilters = { breached: z.enum(['true', 'false']).optional(), slaAtRiskOnly: z.enum(['true', 'false']).optional() };
/**
 * ADR-0161 §5, §9: the order of a column: the priority and the subject of the first ticket, `due` (the nearest due instant of a running clock), `state` (the lifecycle),
 * `team` and `assignee` (the name; the assignee holds the current leg, taken or not) and `opened` (when it was opened). What has no value goes last in BOTH directions,
 * and a tie goes on in the order of the list. Without `sort` the list has its own order, and `direction` is a 422. `asc` (the default) is URGENT first, A to Z, the
 * nearest due, the first state and the oldest. A cursor belongs to one order and one direction: under another it is a 422.
 */
const escalationOrder = { sort: z.enum(['priority', 'subject', 'due', 'state', 'team', 'assignee', 'opened']).optional(), direction: z.enum(['asc', 'desc']).optional() };
const directionNeedsSort = { path: ['direction'], error: 'validation.invalid' };
const hasSortForDirection = (query: { readonly sort?: string | undefined; readonly direction?: string | undefined }): boolean => query.direction === undefined || query.sort !== undefined;
const listEscalationsFilters = { teamId: id.optional(), productId: id.optional(), state: queueStateFilter.optional(), assignee: queueAssigneeFilter.optional(), ...slaFilters };
const listMyEscalationsFilters = { scope: z.enum(['all', 'assigned', 'opened']).optional(), state: myStateFilter.optional(), ...slaFilters };
/**
 * `GET /v1/escalations` (the queue, ADR-0055 §1, ADR-0129 §6): of one team (`teamId`), or, without it, of every team the agent may read in `productId` (a 422 naming
 * `productId` when neither is given; with both, the team decides). `state`: one of the five, `open` or `closed`; without it, every state: the open ones first, the
 * nearest due of a level clock first, then the closed ones, the most recently closed first. `assignee=me` (ADR-0134 §1): only what the agent holds on the current
 * leg, with the same scope and order. `breached` and `slaAtRiskOnly` (ADR-0161 §8) keep the late ones, and `sort` with `direction` (§9) change the order. Keyset pages (STRICT: a key it does not know is a 422).
 */
export const listEscalationsQuerySchema = z
  .strictObject({ ...listEscalationsFilters, ...escalationOrder, limit: pageLimitSchema, cursor: pageCursorSchema })
  .refine(hasTeamOrProduct, needsTeamOrProduct)
  .refine(hasSortForDirection, directionNeedsSort);
export type ListEscalationsQuery = z.infer<typeof listEscalationsQuerySchema>;
/**
 * `GET /v1/me/escalations` («Mis derivaciones», ADR-0062 §3, ADR-0129 §6): the view, `all` (the default: every ticket of the agent's help desk teams), `assigned` (the
 * tickets assigned to the agent) or `opened` (the escalations the agent opened), and a page. `state`, in any view: `all` (the default), `open`, `closed` or one of the
 * five states. `breached`, `slaAtRiskOnly`, `sort` and `direction` (ADR-0161 §8, §9) as in the queue. STRICT: a key it does not know is a 422.
 */
export const listMyEscalationsQuerySchema = z.strictObject({ ...listMyEscalationsFilters, ...escalationOrder, limit: pageLimitSchema, cursor: pageCursorSchema }).refine(hasSortForDirection, directionNeedsSort);
export type ListMyEscalationsQuery = z.infer<typeof listMyEscalationsQuerySchema>;

/** The most states one request of the counts names: the five there are. */
const MAX_COUNTED_STATES = 5;
/** The states to count (ADR-0129 §6), as names separated by commas (no spaces, at most five), like `statusIds` of the board's counts. Without it, the five. */
const countedStates = z
  .string()
  .regex(new RegExp(`^(PENDING|IN_PROGRESS|AWAITING_INFORMATION|RESOLVED|RETURNED)(,(PENDING|IN_PROGRESS|AWAITING_INFORMATION|RESOLVED|RETURNED)){0,${MAX_COUNTED_STATES - 1}}$`))
  .optional();
/** `GET /v1/escalations/state-counts` (ADR-0129 §6): the filters of the queue without its page, and the states to count. STRICT, like the list. */
export const escalationStateCountsQuerySchema = z.strictObject({ ...listEscalationsFilters, states: countedStates }).refine(hasTeamOrProduct, needsTeamOrProduct); // no component of its own, as the list's query
export type EscalationStateCountsQuery = z.infer<typeof escalationStateCountsQuerySchema>;
/** `GET /v1/me/escalations/state-counts` (ADR-0129 §6): the filters of «Mis derivaciones» without its page, and the states to count. */
export const myEscalationStateCountsQuerySchema = z.strictObject({ ...listMyEscalationsFilters, states: countedStates });
export type MyEscalationStateCountsQuery = z.infer<typeof myEscalationStateCountsQuerySchema>;

/** The total of one state (ADR-0129 §6): at most the cap (1000); `capped` says the count reached it, so there may be more. */
export const escalationStateCountSchema = z.object({ state: escalationStateSchema, count: z.number().int().min(0), capped: z.boolean() }).meta({ id: 'EscalationStateCount' });
export type EscalationStateCount = z.infer<typeof escalationStateCountSchema>;
/** The answer of both `state-counts` endpoints: a capped count per state, and nothing of any escalation. */
export const escalationStateCountsSchema = z.object({ counts: z.array(escalationStateCountSchema) }).meta({ id: 'EscalationStateCounts' });
export type EscalationStateCounts = z.infer<typeof escalationStateCountsSchema>;
export const escalationQueueSchema = z.object({ items: z.array(escalationSummarySchema), nextCursor: z.string().nullable() }).meta({ id: 'EscalationQueue' });
export type EscalationQueue = z.infer<typeof escalationQueueSchema>;

/** A related ticket that was not linked when its related ticket was escalated (ADR-0076 §2): its id and why. */
export const escalationRelatedLinkSkipSchema = z
  .object({
    ticketId: id,
    reason: z.enum(['PENDING_TRIAGE', 'DISCARDED', 'FROZEN', 'SOLVED', 'CLOSED', 'OTHER_PRODUCT', 'ESCALATION_LIMIT_REACHED', 'NOT_ALLOWED', 'NOT_FOUND', 'ESCALATION_CLOSED']),
  })
  .meta({ id: 'EscalationRelatedLinkSkip' });
export type EscalationRelatedLinkSkip = z.infer<typeof escalationRelatedLinkSkipSchema>;

/**
 * `GET /v1/escalations/:id`: the whole escalation for the help desk that owns the ticket, the team it is at and the product's supervisors. Internal (golden
 * rule 2): never served to a customer. Its texts are personal data.
 */
export const escalationSchema = escalationSummarySchema
  .extend({
    reason: z.string(),
    summary: z.string(),
    openedBy: id,
    legs: z.array(escalationLegSchema),
    informationRequests: z.array(
      z.object({ id, question: z.string(), askedBy: id, askedAt: instant, answer: z.string().nullable(), answeredBy: id.nullable(), answeredAt: instant.nullable() }).meta({ id: 'EscalationInformationRequest' }),
    ),
    notes: z.array(z.object({ id, authorId: id, body: z.string(), createdAt: instant }).meta({ id: 'EscalationNote' })),
    closure: z.object({ kind: z.enum(['RESOLVED', 'RETURNED']), text: z.string(), by: id, at: instant }).nullable(),
    /**
     * ADR-0066 §5: the ticket the escalation was opened for (the first of `ticketIds`), which is never unlinked. Optional on the wire only so that a client
     * built before it still reads an escalation.
     */
    originTicketId: id.optional(),
    /**
     * ADR-0076 §2: the related tickets of the origin ticket that were not linked when it was escalated, each with why: the reasons of `TICKET_NOT_LINKABLE`,
     * the cap of tickets (`ESCALATION_LIMIT_REACHED`), the agent who escalated may no longer link (`NOT_ALLOWED`), the ticket is gone (`NOT_FOUND`), or the
     * escalation closed first (`ESCALATION_CLOSED`). Ids only, for the help desk that owns the ticket: empty for anyone else. Optional on the wire only so that
     * a client built before it still reads an escalation.
     */
    relatedLinkSkips: z.array(escalationRelatedLinkSkipSchema).optional(),
    /** ADR-0191 §5: of the ticket it was opened for, whose customer its texts speak of. */
    ...frozenMark,
  })
  .meta({ id: 'Escalation' });
export type Escalation = z.infer<typeof escalationSchema>;
