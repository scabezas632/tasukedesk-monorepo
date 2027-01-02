import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { assignTicketRequestSchema, changeTicketPriorityRequestSchema, changeTicketSubjectRequestSchema, changeTicketTopicRequestSchema, changeTicketBulletinRequestSchema, changeTicketTagsRequestSchema, changeTicketParticipantsRequestSchema, ticketTagsSchema, setTicketSatisfactionSurveySuppressedRequestSchema, customerMessageCreatedSchema, customerOpenTicketsSchema, ticketParticipantsSchema, linkTicketCustomerCompanyRequestSchema, discardTicketRequestSchema, moveTicketToProductRequestSchema, splitTicketRequestSchema, ticketMovedToProductSchema, listTicketsQuerySchema, messageCreatedSchema, openTicketRequestSchema, ticketAssignmentSchema, ticketDiscardSchema, ticketListSchema, ticketStatusCountsQuerySchema, ticketStatusCountsSchema, ticketTopicCountsQuerySchema, ticketTopicCountsSchema, noteRequestSchema, ticketMessageRequestSchema, ticketOpenedSchema, ticketTransitionSchema, ticketViewSchema, transitionTicketRequestSchema, listTicketActivityQuerySchema, ticketActivityPageSchema, searchTicketsRequestSchema, ticketSearchPageSchema } from '@tasuke/contracts';
import type { Attachment, MessageEmail, AssignTicketRequest, ChangeTicketPriorityRequest, ChangeTicketSubjectRequest, ChangeTicketTopicRequest, ChangeTicketBulletinRequest, ChangeTicketTagsRequest, ChangeTicketParticipantsRequest, TicketTags, SetTicketSatisfactionSurveySuppressedRequest, CustomerMessageCreated, CustomerOpenTickets, TicketParticipants, LinkTicketCustomerCompanyRequest, DiscardTicketRequest, MoveTicketToProductRequest, SplitTicketRequest, TicketMovedToProduct, ListTicketsQuery as WireListTicketsQuery, MessageCreated, NoteRequest, OpenTicketRequest, TicketAssignment, TicketDiscard, TicketList as WireTicketList, TicketStatusCounts, TicketTopicCounts, TicketTopicCountsQuery, TicketStatusCountsQuery, TicketMessageRequest, TicketOpened, TicketTransition, TicketView as WireTicketView, TransitionTicketRequest, AgentTicketView as WireAgentTicketView, ListTicketActivityQuery, TicketActivityPage, SearchTicketsRequest, TicketSearchPage as WireTicketSearchPage } from '@tasuke/contracts';
import { problemDetailsSchema, ticketHasOpenDependenciesProblemSchema, changeTicketCustomFieldsRequestSchema, ticketCustomFieldsSchema } from '@tasuke/contracts';
import type { ChangeTicketCustomFieldsRequest, TicketCustomFields } from '@tasuke/contracts';
import { ApiBody, ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { ContactAuthGuard, CurrentContact, OptionalCustomerTokenData } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { CustomerTokenData } from '../../../contacts/application/ports/customer-token.verifier.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { RequireScopes } from '../../../identity/infrastructure/http/api-key.guard.js';
import { withFrozenMark } from '../../../shared/infrastructure/http/frozen-mark-wire.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { AddCustomerMessage } from '../../application/add-customer-message.js';
import { AddInternalNote } from '../../application/add-internal-note.js';
import { AssignTicket } from '../../application/assign-ticket.js';
import { ChangeTicketPriority } from '../../application/change-ticket-priority.js';
import { ChangeTicketTopic } from '../../application/change-ticket-topic.js';
import { ChangeTicketBulletin } from '../../application/change-ticket-bulletin.js';
import { ChangeTicketTags } from '../../application/change-ticket-tags.js';
import { ChangeTicketCustomFields } from '../../application/change-ticket-custom-fields.js';
import { CUSTOM_FIELDS_422 } from './custom-fields-openapi.js';
import { customerCustomFieldValuesToWire, customFieldChangesToWire, customFieldValuesToWire } from './custom-field-values-wire.js';
import { SetTicketSatisfactionSurveySuppressed } from '../../application/set-ticket-satisfaction-survey-suppressed.js';
import { CountCustomerOpenTickets } from '../../application/count-customer-open-tickets.js';
import { GetTicketParticipants } from '../../application/get-ticket-participants.js';
import type { TicketParticipantsView } from '../../application/get-ticket-participants.js';
import { ChangeTicketParticipants } from '../../application/change-ticket-participants.js';
import { LinkTicketCustomerToCompany } from '../../application/link-ticket-customer-to-company.js';
import { ChangeTicketSubject } from '../../application/change-ticket-subject.js';
import { DiscardTicket } from '../../application/discard-ticket.js';
import { GetTicket } from '../../application/get-ticket.js';
import { GetTicketActivity } from '../../application/get-ticket-activity.js';
import type { AgentTicketView, AttachmentView, TicketView } from '../../application/get-ticket.js';
import type { SlaClockView, TicketSlaDetailView, TicketSlaView } from '../../application/ticket-sla-readout.js';
import { ListTickets } from '../../application/list-tickets.js';
import { CountTicketsByStatus } from '../../application/count-tickets-by-status.js';
import { CountTickets } from '../../application/count-tickets.js';
import { OpenTicket } from '../../application/open-ticket.js';
import { RestoreDiscardedTicket } from '../../application/restore-discarded-ticket.js';
import { MoveTicketToProduct } from '../../application/move-ticket-to-product.js';
import { SearchTickets } from '../../application/search-tickets.js';
import type { TicketListItem } from '../../application/list-tickets.js';
import { SplitTicket } from '../../application/split-ticket.js';
import { TransitionTicket } from '../../application/transition-ticket.js';
import { ContactOrAgentGuard, ServiceOrContactGuard, TicketActor } from './intake-guards.js';

/** The id of a ticket in a path. Any text up to a bound: what is not a ticket's id is "not found" (404), the same as an id that does not exist. */
const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;
/** The ids of a ticket and of one of its messages in a path: any text up to a bound, and what is not an id is "not found", as for a ticket. */
const messagePath = z.object({ id: z.string().min(1).max(100), messageId: z.string().min(1).max(100) });
type MessagePath = z.infer<typeof messagePath>;

const iso = (date: Date): string => date.toISOString();

const isoOrNull = (date: Date | null): string | null => (date === null ? null : iso(date));
/** ADR-0128 §4: the date ranges of the list, the search and the board counts, as sent (the use case reads the instants and refuses an end before the start). */
const rangesOf = (from: { readonly createdFrom?: string | undefined; readonly createdTo?: string | undefined; readonly solvedFrom?: string | undefined; readonly solvedTo?: string | undefined }) => ({
  ...(from.createdFrom === undefined ? {} : { createdFrom: from.createdFrom }),
  ...(from.createdTo === undefined ? {} : { createdTo: from.createdTo }),
  ...(from.solvedFrom === undefined ? {} : { solvedFrom: from.solvedFrom }),
  ...(from.solvedTo === undefined ? {} : { solvedTo: from.solvedTo }),
});
const slaClockToWire = (clock: SlaClockView) => ({ ...clock, dueAt: isoOrNull(clock.dueAt), breachedAt: isoOrNull(clock.breachedAt), metAt: isoOrNull(clock.metAt) });
/** ADR-0135 §5: a ticket without a live first-response clock sends `null` for it. */
const firstResponseToWire = (clock: SlaClockView | null) => (clock === null ? null : slaClockToWire(clock));
/** ADR-0058 §4: the SLA of a row or of the detail, with its instants as ISO text; absent stays absent. */
const slaToWire = (sla: TicketSlaView | undefined) => (sla === undefined ? {} : { sla: { firstResponse: firstResponseToWire(sla.firstResponse), resolution: slaClockToWire(sla.resolution) } });
/** ADR-0060 §8.6, §8.8: the SLA of the agent's detail also names the policy its clocks kept (absent for clocks that kept none). */
const slaDetailToWire = (sla: TicketSlaDetailView | undefined) => {
  if (sla === undefined) return {};
  const { policyId, policyName, policyDeleted } = sla;
  const policy = policyId === undefined || policyName === undefined || policyDeleted === undefined ? {} : { policyId, policyName, policyDeleted };
  return { sla: { firstResponse: firstResponseToWire(sla.firstResponse), resolution: slaClockToWire(sla.resolution), ...policy } };
};

/** The requester of the agent's view, with the date of its bounced-address flag as ISO text (ADR-0061 §8). */
const contactToWire = ({ addressBounce, ...contact }: AgentTicketView['contact']): WireAgentTicketView['contact'] => ({
  ...contact,
  ...(addressBounce === undefined ? {} : { addressBounce: { bouncedAt: iso(addressBounce.bouncedAt), code: addressBounce.code } }),
});

/** A file of a message on the wire: its expiry instant as ISO text (ADR-0072 §8). */
/** The copy of a ticket on the wire: `participants` is ABSENT, never empty, for whoever may not read the addresses (ADR-0127 §4). */
const participantsToWire = (view: TicketParticipantsView): TicketParticipants =>
  view.participants === undefined ? { count: view.count } : { count: view.count, participants: view.participants.map((participant) => ({ ...participant })) };

const attachmentToWire = (file: AttachmentView): Attachment => ({ ...file, expiredAt: file.expiredAt === null ? null : iso(file.expiredAt) });

/** What the e-mail channel knows of a message (ADR-0048 §4), with the messages it quotes when they were told apart (ADR-0167). */
const emailToWire = ({ quotedMessages, ...email }: NonNullable<AgentTicketView['messages'][number]['email']>): MessageEmail => ({
  ...email,
  rejectedAttachments: email.rejectedAttachments.map((file) => ({ ...file })),
  inlineImages: email.inlineImages.map((marker) => ({ ...marker })),
  ...(quotedMessages === undefined ? {} : { quotedMessages: quotedMessages.map((message) => ({ ...message })) }),
});

/** A row of the list, of a search (ADR-0082 §5) or of the tickets behind a figure (ADR-0192 §6), the same item, on the wire: its instants as ISO text. */
export const ticketListItemToWire = ({ sla, customFields, erasedAt, ...row }: TicketListItem): WireTicketList['items'][number] => ({
  ...withFrozenMark(row),
  ...slaToWire(sla),
  createdAt: iso(row.createdAt),
  lastMessageAt: iso(row.lastMessageAt),
  discard: row.discard === null ? null : { reason: row.discard.reason, discardedAt: iso(row.discard.discardedAt) },
  tagIds: [...row.tagIds], // ADR-0091 §4: the ticket's own tags and, apart, its company's
  companyTagIds: [...row.companyTagIds],
  ...(customFields === undefined ? {} : { customFields: customFieldValuesToWire(customFields) }), // ADR-0118 §10: the columns asked for
  ...(erasedAt === undefined ? {} : { erasedAt: iso(erasedAt) }),
});

/**
 * The wire shape of a view: dates as ISO text. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare,
 * so the shapes cannot drift apart without a test noticing (golden rules 2 and 7).
 */
function toWire(view: TicketView): WireTicketView {
  if (view.viewer === 'CONTACT') {
    const { solvedAt, ...rest } = view;
    return { ...rest, ...(solvedAt === undefined ? {} : { solvedAt: iso(solvedAt) }), createdAt: iso(view.createdAt), customFields: customerCustomFieldValuesToWire(view.customFields), editableCustomFields: (view.editableCustomFields ?? []).map((f) => ({ ...f, options: f.options.map((o) => ({ ...o })) })), messages: view.messages.map(({ heldAttachments, ...m }) => ({ ...m, createdAt: iso(m.createdAt), attachments: m.attachments.map(attachmentToWire), ...(heldAttachments === undefined ? {} : { heldAttachments: heldAttachments.map((file) => ({ ...file })) }) })) };
  }
  const { sla, fieldAttachments, erasedAt, ...rest } = view;
  return {
    ...withFrozenMark(rest),
    ...slaDetailToWire(sla),
    createdAt: iso(view.createdAt),
    lastMessageAt: iso(view.lastMessageAt),
    contact: contactToWire(view.contact),
    tagIds: [...view.tagIds],
    groupId: view.groupId ?? null, // ADR-0116 §8: null for a ticket that did not enter through a group
    aliasLabel: view.aliasLabel ?? null,
    systemContext: view.systemContext ?? null, // ADR-0118 §8: agents only; the customer branch above never carries it
    customFields: customFieldValuesToWire(view.customFields), // ADR-0118 §3: every value; the customer branch carries only the ones visible to them
    ...(fieldAttachments === undefined ? {} : { fieldAttachments: fieldAttachments.map(attachmentToWire) }), // ADR-0143 §4: the files in no message, for the activity; absent when there are none
    discard: view.discard === null ? null : { reason: view.discard.reason, discardedAt: iso(view.discard.discardedAt) },
    ...(erasedAt === undefined ? {} : { erasedAt: iso(erasedAt) }),
    messages: view.messages.map((m) => ({
      ...m,
      createdAt: iso(m.createdAt),
      attachments: m.attachments.map(attachmentToWire),
      email: m.email === null ? null : emailToWire(m.email),
      links: (m.links ?? []).map((link) => ({ ...link })),
      tables: (m.tables ?? []).map((table) => ({ ...table })),
      reply:
        m.reply === null
          ? null
          : {
              ...m.reply,
              sendAt: iso(m.reply.sendAt),
              sentAt: m.reply.sentAt === null ? null : iso(m.reply.sentAt),
              waitingForChannelSince: m.reply.waitingForChannelSince === null ? null : iso(m.reply.waitingForChannelSince),
              deliveryDelayedAt: m.reply.deliveryDelayedAt === null ? null : iso(m.reply.deliveryDelayedAt),
            },
    })),
  };
}

/**
 * Tickets over HTTP (ADR-0016): an adapter that translates a request into a command with an identified actor (golden rule 3) and an
 * `Err` into a problem (`orProblem`). The guards authenticate, the use cases authorize. Where two kinds of caller share a route, the
 * header that is present picks the guard: `X-API-Key` for a product backend, `product-key` for a customer, a Tasuke access token for
 * an agent (see `intake-guards.ts`). Nothing here knows a rule of the domain.
 */
@Controller({ path: 'tickets', version: '1' })
export class TicketsController {
  constructor(
    private readonly openTicket: OpenTicket,
    private readonly getTicket: GetTicket,
    private readonly addCustomerMessage: AddCustomerMessage,
    private readonly addInternalNote: AddInternalNote,
    private readonly listTickets: ListTickets,
    private readonly assignTicket: AssignTicket,
    private readonly changeTicketSubject: ChangeTicketSubject,
    private readonly changeTicketPriority: ChangeTicketPriority,
    private readonly changeTicketTopic: ChangeTicketTopic,
    private readonly changeTicketBulletin: ChangeTicketBulletin,
    private readonly changeTicketTags: ChangeTicketTags,
    private readonly setTicketSatisfactionSurveySuppressed: SetTicketSatisfactionSurveySuppressed,
    private readonly linkCustomerCompany: LinkTicketCustomerToCompany,
    private readonly countOpenTickets: CountCustomerOpenTickets,
    private readonly getTicketParticipants: GetTicketParticipants,
    private readonly changeTicketParticipants: ChangeTicketParticipants,
    private readonly transitionTicket: TransitionTicket,
    private readonly discardTicket: DiscardTicket,
    private readonly restoreTicket: RestoreDiscardedTicket,
    private readonly splitTicket: SplitTicket,
    private readonly countByStatus: CountTicketsByStatus,
    private readonly getTicketActivity: GetTicketActivity,
    private readonly searchTickets: SearchTickets,
    private readonly moveTicketToProduct: MoveTicketToProduct,
    private readonly changeTicketCustomFields: ChangeTicketCustomFields,
    private readonly countTickets: CountTickets,
  ) {}

  /**
   * A customer (token of their product + `product-key`) or a product backend (an API key that holds `tickets:create`) opens a ticket.
   * Idempotent by `externalId`: a retry answers the same ticket with 200 and writes nothing, the first request answers 201. A customer's first message may carry
   * their pending uploads (`attachmentIds`, ADR-0111): 404 `ATTACHMENT_NOT_FOUND`, 409 `ATTACHMENT_NOT_AVAILABLE` (not theirs, taken, held by the antivirus),
   * 413 and 422 past the limits of a message; a service that sends any gets 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED`.
   */
  @Post()
  @UseGuards(ServiceOrContactGuard)
  @RequireScopes('tickets:create')
  @ApiOk(ticketOpenedSchema, { status: 201, description: 'The ticket was opened' })
  @ApiOk(ticketOpenedSchema, { status: 200, description: 'An earlier request with the same externalId had opened it: nothing was written' })
  @ApiProblems(401, 403, 404, 409, 413, 500, 503)
  @ApiResponse(CUSTOM_FIELDS_422)
  async open(
    @Body({ schema: openTicketRequestSchema }) body: OpenTicketRequest,
    @TicketActor() actor: ActorRef,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
    @OptionalCustomerTokenData() token: CustomerTokenData | undefined,
  ): Promise<TicketOpened> {
    const opened = orProblem(
      await this.openTicket.execute({
        actor,
        body: body.body,
        ...(body.externalId === undefined ? {} : { externalId: body.externalId }),
        ...(body.topicId === undefined ? {} : { topicId: body.topicId }),
        ...(body.aliasId === undefined ? {} : { aliasId: body.aliasId }),
        ...(body.subject === undefined ? {} : { subject: body.subject }),
        ...(body.requester === undefined ? {} : { requester: { email: body.requester.email, ...(body.requester.displayName === undefined ? {} : { displayName: body.requester.displayName }) } }),
        ...(body.attachmentIds === undefined ? {} : { attachmentIds: body.attachmentIds }),
        ...(body.bulletinId === undefined ? {} : { bulletinId: body.bulletinId }), // ADR-0173 §4: the use case drops one the customer is not shown
        ...(body.systemContext === undefined ? {} : { systemContext: body.systemContext }), // ADR-0118 §8: the use case cleans it and drops what it may not keep
        ...(body.customFields === undefined ? {} : { customFields: body.customFields }), // ADR-0118 §3: the use case validates them against the product's form
        ...(token === undefined ? {} : { tokenData: token }), // ADR-0118 §7, §8: the verified token of THIS request, for a customer only
        ...(body.context === undefined ? {} : { context: body.context }), // ADR-0118 §8: the use case keeps only declared keys of the right trust
      }),
    );
    response.status(opened.created ? 201 : 200);
    return { id: opened.ticketId, number: opened.number };
  }

  /**
   * The tickets an agent may see, a page at a time (docs/04 "Consultas"): the personal inbox, the queue of a team, a queue by status category or by status (a column of the
   * board, ADR-0064), by priority, by source or by topic (each of those filters but the status takes several values, `?priority=HIGH&priority=URGENT`: any of them, and every filter
   * given), the exact number, the number of an imported ticket in Zendesk (`zendeskNumber`, ADR-0078 §5), (`discarded=true`) the discarded tickets, (`breached=true`, ADR-0058 §4) the breached ones, (`slaAtRisk=true`, ADR-0074 §1) the ones at risk or
   * breached, (`slaAtRiskOnly=true`, ADR-0159 §6) the ones at risk and not breached and (`syncRole`, ADR-0074 §1) the ones in the holder of a sync role. The order is `sort`: `newest` (the default), `oldest`, `priority`
   * (URGENT first), `triage` (priority, then the nearest SLA due instant, then the longest wait) or `due` (the nearest SLA due instant), each with cursors of its own: a cursor of another sort is a 422. ADR-0161 §9: `sort` also takes `subject`, `status`, `assignee`, `lastMessage` and `customField` (with `sortCustomFieldId`), and `direction` (`asc` or `desc`)
   * for those and for `priority` and `due`: the tickets without a value last in both directions. What an agent may see is decided in the query, and the filters only take tickets away from it.
   */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketListSchema)
  @ApiProblems(401, 403, 422, 500) // no 503: only a customer's key set or an identity provider can be "temporarily unavailable"; a store that fails is a 500
  async list(@Query({ schema: listTicketsQuerySchema }) query: WireListTicketsQuery, @CurrentActor() actor: AgentActorRef): Promise<WireTicketList> {
    const page = orProblem(
      await this.listTickets.execute({
        actor,
        ...(query.productId === undefined ? {} : { productId: query.productId }),
        // Several values of a filter come as the parameter repeated; the contract reads one value or several as a list.
        ...(query.ownerTeamId === undefined ? {} : { ownerTeamIds: query.ownerTeamId }),
        ...(query.statusCategory === undefined ? {} : { statusCategories: query.statusCategory }),
        ...(query.statusId === undefined ? {} : { statusId: query.statusId }),
        ...(query.assignee === undefined ? {} : { assignees: query.assignee }),
        ...(query.sort === undefined ? {} : { sort: query.sort }),
        ...(query.direction === undefined ? {} : { direction: query.direction }), // ADR-0161 §9
        ...(query.sortCustomFieldId === undefined ? {} : { sortCustomFieldId: query.sortCustomFieldId }),
        ...(query.number === undefined ? {} : { number: query.number }),
        ...(query.zendeskNumber === undefined ? {} : { zendeskNumber: query.zendeskNumber }), // ADR-0078 §5
        ...(query.priority === undefined ? {} : { priorities: query.priority }),
        ...(query.source === undefined ? {} : { sources: query.source }),
        ...(query.topicId === undefined ? {} : { topicIds: query.topicId }),
        ...(query.topicScope === undefined ? {} : { topicScope: query.topicScope }),
        ...(query.tagId === undefined ? {} : { tagIds: query.tagId }), // ADR-0091 §4
        ...(query.companyTagId === undefined ? {} : { companyTagIds: query.companyTagId }),
        ...(query.bulletinId === undefined ? {} : { bulletinId: query.bulletinId }), // ADR-0173 §5
        ...(query.companyId === undefined ? {} : { companyId: query.companyId }),
        ...(query.contactId === undefined ? {} : { contactId: query.contactId }),
        ...(query.discarded === undefined ? {} : { discarded: query.discarded === 'true' }),
        ...(query.breached === undefined ? {} : { breached: query.breached === 'true' }),
        ...rangesOf(query),
        ...(query.slaAtRisk === undefined ? {} : { slaAtRisk: query.slaAtRisk === 'true' }),
        ...(query.slaAtRiskOnly === undefined ? {} : { slaAtRiskOnly: query.slaAtRiskOnly === 'true' }), // ADR-0159 §6
        ...(query.syncRole === undefined ? {} : { syncRole: query.syncRole }),
        ...(query.customField === undefined ? {} : { customFields: query.customField }), // ADR-0118 §10: checked against the product's catalog
        ...(query.customFieldColumn === undefined ? {} : { customFieldColumns: query.customFieldColumn }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(ticketListItemToWire), nextCursor: page.nextCursor };
  }

  /**
   * ADR-0082 §5: the tickets an agent may list whose subject, excerpt or number has the words of `q`, most relevant first, with the filters of the list (as JSON values). A READ
   * whose text travels in the body, never in a URL, so it is a POST answered with 200. At most 200 matches, a page of 25 (up to 50) at a time, with the cursor it answered;
   * `truncated` says more match, `degraded` that the organization chose Atlas Search and the text indexes answered. The text is personal data (§7): it is never logged nor
   * repeated in a problem (a refused one is a 422 naming `#/q`). Declared before `:id`, as `status-counts`.
   */
  @Post('search')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketSearchPageSchema, { description: 'A page of the tickets that match (a read: nothing is written)' })
  @ApiProblems(401, 403, 422, 500) // like the list: no 503
  async search(@Body({ schema: searchTicketsRequestSchema }) body: SearchTicketsRequest, @CurrentActor() actor: AgentActorRef): Promise<WireTicketSearchPage> {
    const page = orProblem(
      await this.searchTickets.execute({
        actor,
        text: body.q,
        ...(body.productId === undefined ? {} : { productId: body.productId }),
        ...(body.ownerTeamId === undefined ? {} : { ownerTeamIds: body.ownerTeamId }),
        ...(body.statusCategory === undefined ? {} : { statusCategories: body.statusCategory }),
        ...(body.statusId === undefined ? {} : { statusId: body.statusId }),
        ...(body.assignee === undefined ? {} : { assignees: body.assignee }),
        ...(body.priority === undefined ? {} : { priorities: body.priority }),
        ...(body.source === undefined ? {} : { sources: body.source }),
        ...(body.topicId === undefined ? {} : { topicIds: body.topicId }),
        ...(body.topicScope === undefined ? {} : { topicScope: body.topicScope }),
        ...(body.tagId === undefined ? {} : { tagIds: body.tagId }), // ADR-0091 §4
        ...(body.companyTagId === undefined ? {} : { companyTagIds: body.companyTagId }),
        ...(body.bulletinId === undefined ? {} : { bulletinId: body.bulletinId }), // ADR-0173 §5
        ...(body.companyId === undefined ? {} : { companyId: body.companyId }),
        ...(body.contactId === undefined ? {} : { contactId: body.contactId }),
        ...(body.discarded === undefined ? {} : { discarded: body.discarded }),
        ...(body.breached === undefined ? {} : { breached: body.breached }),
        ...rangesOf(body),
        ...(body.slaAtRisk === undefined ? {} : { slaAtRisk: body.slaAtRisk }),
        ...(body.slaAtRiskOnly === undefined ? {} : { slaAtRiskOnly: body.slaAtRiskOnly }), // ADR-0159 §6
        ...(body.syncRole === undefined ? {} : { syncRole: body.syncRole }),
        ...(body.customField === undefined ? {} : { customFields: body.customField }), // ADR-0118 §10
        ...(body.customFieldColumn === undefined ? {} : { customFieldColumns: body.customFieldColumn }),
        ...(body.pageSize === undefined ? {} : { limit: body.pageSize }),
        ...(body.cursor === undefined ? {} : { cursor: body.cursor }),
      }),
    );
    return {
      items: page.items.map(ticketListItemToWire),
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
      degraded: page.degraded,
      truncated: page.truncated,
    };
  }

  /**
   * ADR-0064 §5: the totals of the columns of the board: how many tickets of each status of the product the list would show with the same filters (the same scope, in the
   * query), each capped at 1000 (`capped`). `statusIds` (ids separated by commas, at most 50) counts only those; without it, every status of the product, archived ones
   * included. Nothing of a ticket is answered. Declared before `:id`, which would otherwise take `status-counts` as an id.
   */
  @Get('status-counts')
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketStatusCountsSchema)
  @ApiProblems(401, 403, 422, 500) // like the list: no 503
  async statusCounts(@Query({ schema: ticketStatusCountsQuerySchema }) query: TicketStatusCountsQuery, @CurrentActor() actor: AgentActorRef): Promise<TicketStatusCounts> {
    return orProblem(
      await this.countByStatus.execute({
        actor,
        productId: query.productId,
        ...(query.statusIds === undefined ? {} : { statusIds: query.statusIds.split(',') }),
        // The filters of the list, several values each as there (ADR-0064 §5: the same tickets).
        ...(query.ownerTeamId === undefined ? {} : { ownerTeamIds: query.ownerTeamId }),
        ...(query.statusCategory === undefined ? {} : { statusCategories: query.statusCategory }),
        ...(query.assignee === undefined ? {} : { assignees: query.assignee }),
        ...(query.number === undefined ? {} : { number: query.number }),
        ...(query.zendeskNumber === undefined ? {} : { zendeskNumber: query.zendeskNumber }), // ADR-0078 §5
        ...(query.priority === undefined ? {} : { priorities: query.priority }),
        ...(query.source === undefined ? {} : { sources: query.source }),
        ...(query.topicId === undefined ? {} : { topicIds: query.topicId }),
        ...(query.topicScope === undefined ? {} : { topicScope: query.topicScope }),
        ...(query.tagId === undefined ? {} : { tagIds: query.tagId }), // ADR-0091 §4
        ...(query.companyTagId === undefined ? {} : { companyTagIds: query.companyTagId }),
        ...(query.bulletinId === undefined ? {} : { bulletinId: query.bulletinId }), // ADR-0173 §5
        ...(query.companyId === undefined ? {} : { companyId: query.companyId }),
        ...(query.contactId === undefined ? {} : { contactId: query.contactId }),
        ...(query.discarded === undefined ? {} : { discarded: query.discarded === 'true' }),
        ...(query.breached === undefined ? {} : { breached: query.breached === 'true' }),
        ...rangesOf(query),
        ...(query.slaAtRisk === undefined ? {} : { slaAtRisk: query.slaAtRisk === 'true' }),
        ...(query.slaAtRiskOnly === undefined ? {} : { slaAtRiskOnly: query.slaAtRiskOnly === 'true' }), // ADR-0159 §6
        ...(query.syncRole === undefined ? {} : { syncRole: query.syncRole }),
        ...(query.customField === undefined ? {} : { customFields: query.customField }), // ADR-0118 §10
      }),
    ) as TicketStatusCounts;
  }

  /**
   * ADR-0170 §4: how many tickets of the product created in the period each topic has, the most first, so whoever writes the articles sees which are missing. The tickets are the ones the
   * list shows the caller, each count capped at 1000 (`capped`). Nothing of a ticket is answered. Declared before `:id`, as `status-counts`.
   */
  @Get('topic-counts')
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketTopicCountsSchema)
  @ApiProblems(401, 403, 422, 500) // like the list: no 503
  async topicCounts(@Query({ schema: ticketTopicCountsQuerySchema }) query: TicketTopicCountsQuery, @CurrentActor() actor: AgentActorRef): Promise<TicketTopicCounts> {
    const { groups = [] } = orProblem(await this.countTickets.execute({ actor, ...query, groupBy: 'topic', timeZone: 'UTC' })); // the zone only cuts periods
    return { counts: groups.map(({ key, count, capped }) => ({ topicId: key, count, capped })) };
  }

  /** The customer who owns the ticket reads it with its PUBLIC messages; an agent of the product reads it with every message. Anyone else gets a 404. */
  @Get(':id')
  @UseGuards(ContactOrAgentGuard)
  @ApiOk(ticketViewSchema)
  @ApiProblems(401, 403, 404, 500, 503) // 403: ORIGIN_NOT_ALLOWED, a page of another product's origin (ADR-0044)
  async get(@Param({ schema: ticketPath }) path: TicketPath, @TicketActor() actor: ActorRef, @OptionalCustomerTokenData() token: CustomerTokenData | undefined): Promise<WireTicketView> {
    // ADR-0118 §7: a customer's editable HOST fields carry the options of the token of this request.
    return toWire(orProblem(await this.getTicket.execute({ actor, ticketId: path.id, ...(token === undefined ? {} : { hostOptions: token.fieldOptions }) })));
  }

  /**
   * ADR-0067 §7: the history of the ticket, newest first (`occurredAt`, then the event), a page at a time: one fact per line with its actor and its ids and codes,
   * never an address or a word of a message (golden rules 2 and 7). Agents only. The facts of an escalation only for whoever may read that escalation; 404 to
   * whoever does not read the ticket; 422 `INVALID_TICKET_QUERY` for a limit or a cursor that is not what it says.
   */
  @Get(':id/activity')
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketActivityPageSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async activity(@Param({ schema: ticketPath }) path: TicketPath, @Query({ schema: listTicketActivityQuerySchema }) query: ListTicketActivityQuery, @CurrentActor() actor: AgentActorRef): Promise<TicketActivityPage> {
    const page = orProblem(await this.getTicketActivity.execute({ actor, ticketId: path.id, limit: query.limit, cursor: query.cursor }));
    return { items: page.items.map(({ eventId, occurredAt, actor: by, fact }) => ({ id: eventId, occurredAt: iso(occurredAt), actor: { ...by }, ...(fact.type === 'CUSTOM_FIELDS_CHANGED' ? { ...fact, changes: customFieldChangesToWire(fact.changes) } : fact) })), nextCursor: page.nextCursor, ticketNumbers: page.ticketNumbers.map((linked) => ({ ...linked })) };
  }

  /**
   * The customer who owns the ticket writes on it: a PUBLIC message (ADR-0035). 201 answers the message and the ticket that RECEIVED it, which is the one they
   * wrote on unless it was CLOSED: then it is a follow-up (a new one, or the last of the chain), and the widget switches to it. A SOLVED ticket is reopened by the
   * message. 409 `CONVERSATION_CLOSED` when the ticket was discarded (or the chain ends in a discarded one): nothing is stored and nothing says why, except
   * the fixed `reason: 'MOVED'` of a ticket moved to another product (ADR-0095 section 7), never the ticket it became. 409
   * `PRODUCT_NOT_ACCEPTING_TICKETS` when a follow-up is needed and the product takes no tickets. The message may carry the customer's pending uploads
   * (`attachmentIds`, ADR-0111), and then no text: they go with it to the ticket that receives it (404, 409, 413 and 422 as for a new ticket).
   */
  @Post(':id/messages')
  @UseGuards(ContactAuthGuard)
  @ApiOk(customerMessageCreatedSchema, { status: 201 })
  @ApiProblems(401, 403, 404, 409, 413, 422, 500, 503)
  async addMessage(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: ticketMessageRequestSchema }) body: TicketMessageRequest, @CurrentContact() actor: ContactActor): Promise<CustomerMessageCreated> {
    const { messageId, ticketId } = orProblem(
      await this.addCustomerMessage.execute({ actor, ticketId: path.id, body: body.body, ...(body.attachmentIds === undefined ? {} : { attachmentIds: body.attachmentIds }) }),
    );
    return { id: messageId, ticketId };
  }

  /**
   * "Tomar / asignar ticket" (docs/04, ADR-0063 §3): every agent with a role in the ticket's product takes it, puts it on any active agent of the product
   * or, with `agentId: null`, leaves it without an assignee. Idempotent: the assignee a ticket already has answers 200 and writes nothing. Whoever does
   * not see the ticket gets a 404; an assignee who is not an active agent of the product, 422 `ASSIGNEE_NOT_IN_PRODUCT`.
   */
  @Put(':id/assignee')
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketAssignmentSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async assign(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: assignTicketRequestSchema }) body: AssignTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketAssignment> {
    const { assigneeId } = orProblem(await this.assignTicket.execute({ actor, ticketId: path.id, assigneeId: body.agentId }));
    return { assigneeId }; // the use case found the agent by any spelling of the id: the canonical one is what it answers
  }

  /**
   * ADR-0039: the members of the owner team (the help desk) rewrite what the ticket is about, or clear it with an explicit `null`. Internal: the customer's view never has a
   * subject and nothing is sent to them. The change is audited by ids only. Idempotent: the subject it already has answers 204 and writes nothing. 403 to one who sees the
   * ticket and may not (a supervisor outside the team); 404 to whoever does not see it; 409 for a CLOSED or discarded ticket; 422 for a subject that cannot be one.
   */
  @Put(':id/subject')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The ticket has that subject' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeSubject(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketSubjectRequestSchema }) body: ChangeTicketSubjectRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeTicketSubject.execute({ actor, ticketId: path.id, subject: body.subject }));
  }

  /**
   * ADR-0086 §4: the owner help desk marks whether the ticket may receive a satisfaction survey. Idempotent. 403 to one who sees the ticket and may not; 404 to whoever does not
   * see it; 409 for a CLOSED or discarded ticket.
   */
  @Put(':id/satisfaction-survey-suppressed')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The ticket has that satisfaction survey suppression flag' })
  @ApiProblems(401, 403, 404, 409, 500)
  async setSatisfactionSurveySuppressed(
    @Param({ schema: ticketPath }) path: TicketPath,
    @Body({ schema: setTicketSatisfactionSurveySuppressedRequestSchema }) body: SetTicketSatisfactionSurveySuppressedRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.setTicketSatisfactionSurveySuppressed.execute({ actor, ticketId: path.id, suppressed: body.suppressed }));
  }

  /**
   * A7: the members of the owner team (the help desk) set how urgent the ticket is, one of the fixed priorities of ADR-0020. Internal: the customer's view has no priority and
   * nothing is sent to them. The change is audited by ids and the two priorities. Idempotent: the priority it already has answers 204 and writes nothing. 403 to one who sees the
   * ticket and may not (a supervisor outside the team); 404 to whoever does not see it; 409 for a CLOSED or discarded ticket; 422 for a priority outside the fixed set.
   */
  @Put(':id/priority')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The ticket has that priority' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changePriority(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketPriorityRequestSchema }) body: ChangeTicketPriorityRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeTicketPriority.execute({ actor, ticketId: path.id, priority: body.priority }));
  }

  /**
   * ADR-0042 (docs/04 `ChangeTicketTopic`): the members of the owner team put any topic of the product's tree on the ticket, a root or a subtopic, or take it out with `null`. The
   * change is audited by ids only (golden rule 7). Idempotent: the topic it already has answers 204 and writes nothing. 403 to one who sees the ticket and may not (a supervisor
   * outside the team); 404 to whoever does not see it; 409 for a CLOSED or discarded ticket; 422 `TOPIC_NOT_AVAILABLE` for a topic that is not an active topic of the product.
   */
  @Put(':id/topic')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The ticket has that topic' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeTopic(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketTopicRequestSchema }) body: ChangeTicketTopicRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeTicketTopic.execute({ actor, ticketId: path.id, topicId: body.topicId }));
  }

  /**
   * ADR-0173 §5 (docs/04 `ChangeTicketBulletin`): the members of the owner team link the ticket to a published bulletin of Shirase, in the place of the one it has, or take the link
   * away with `null`. Nothing else of the ticket moves and the customer never knows; told in the history and audited by ids only (golden rule 7). Idempotent: the bulletin it already
   * has answers 204 and writes nothing. 403 `TICKET_BULLETIN_NOT_ALLOWED` to one who sees the ticket and may not; 404 to whoever does not see it, who only publishes bulletins
   * included; 409 to link a CLOSED or discarded one, which `null` always takes; 422 `BULLETIN_NOT_AVAILABLE` for a draft or a bulletin that does not exist.
   */
  @Put(':id/bulletin')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The ticket is linked so' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeBulletin(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketBulletinRequestSchema }) body: ChangeTicketBulletinRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeTicketBulletin.execute({ actor, ticketId: path.id, bulletinId: body.bulletinId }));
  }

  /**
   * ADR-0118 §10 over ADR-0063 §2: every agent with a role in the ticket's product sets custom field values of the ticket, or clears them with `null`; the ones it does
   * not name stay. Answers every value of the ticket after the change. A SOLVED ticket takes it; 409 `TICKET_NOT_MODIFIABLE` for a CLOSED or discarded one. 422
   * `CUSTOM_FIELD_NOT_AVAILABLE` for a key that is no visible field of the topic (an archived or hidden one included: their values are kept, not changed) and
   * `CUSTOM_FIELD_INVALID` for a value that does not fit or a REQUIRED field cleared, each key in `customFieldErrors`. Told in the history; never to an integration.
   * Idempotent: the values it already has write nothing. 404 to whoever does not see the ticket. ADR-0143: a FILE value lists the ids of the files, each one a file of a public message
   * the customer wrote in the ticket (404 `ATTACHMENT_NOT_AVAILABLE` otherwise); 413 `ATTACHMENT_TOO_LARGE` past the bytes the fields of the ticket may hold.
   */
  @Put(':id/custom-fields')
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketCustomFieldsSchema)
  @ApiProblems(401, 403, 404, 409, 413, 500) // 404 also: a file that is no file of the customer's public messages of the ticket; 413 and `TOO_MANY_ATTACHMENTS`: the limits of a FILE field (ADR-0143)
  @ApiResponse(CUSTOM_FIELDS_422)
  async changeCustomFields(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketCustomFieldsRequestSchema }) body: ChangeTicketCustomFieldsRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketCustomFields> {
    const { customFields } = orProblem(await this.changeTicketCustomFields.execute({ actor, ticketId: path.id, values: body.values }));
    return { customFields: customFieldValuesToWire(customFields) };
  }

  /**
   * ADR-0091 §2 (docs/04 `ChangeTicketTags`): every agent with a role in the ticket's product, as for its topic, adds tags of the product's catalog to the ticket and removes
   * others. A change, never the whole set, so that two agents tagging at once never undo each other; answers the tags the ticket has after it. A CLOSED or discarded ticket takes it
   * too, and nothing else of the ticket moves. Internal: the customer never reads tags. Audited and told in the history by ids only (golden rule 7). Idempotent: a change that
   * changes nothing answers 200 and writes nothing. 403 to one who sees the ticket and may not; 404 to whoever does not see it (a ticket in triage included); 422 `TAG_NOT_AVAILABLE`
   * for a tag to add that is not an active tag of the product, `TICKET_TAG_LIMIT_REACHED` past 50 tags, `INVALID_TICKET_DATA` for a tag both added and removed.
   */
  @Post(':id/tags')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketTagsSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeTags(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketTagsRequestSchema }) body: ChangeTicketTagsRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketTags> {
    const { tagIds } = orProblem(await this.changeTicketTags.execute({ actor, ticketId: path.id, add: body.add, remove: body.remove }));
    return { tagIds: [...tagIds] };
  }

  /**
   * ADR-0041: a PRODUCT_ADMIN of the product links the customer of the ticket to a company (or unlinks them with `null`) FROM the ticket. The customer is the ticket's: the body never names a
   * contact. The snapshot of this ticket follows and, with `includeOtherOpenTickets`, so does that of the customer's other open tickets in the product (never a solved, closed or discarded one;
   * unlinking touches this ticket only). 403 `CUSTOMER_COMPANY_LINK_NOT_ALLOWED` to one who sees the ticket and may not, 404 to whoever does not see it or for a company that does not exist,
   * 422 for a company that is not an id or the other tickets asked for while unlinking. The same company writes nothing on a ticket that has it.
   */
  @Put(':id/customer-company')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The customer of the ticket belongs to that company (or to none)' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async linkCompany(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: linkTicketCustomerCompanyRequestSchema }) body: LinkTicketCustomerCompanyRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.linkCustomerCompany.execute({ actor, ticketId: path.id, companyId: body.companyId, includeOtherOpenTickets: body.includeOtherOpenTickets === true }));
  }

  /** ADR-0041: how many OTHER open tickets the customer of this one has in the product, among the ones the agent may see: what the link dialog says before it asks. Same roles as linking. */
  @Get(':id/customer-open-tickets')
  @UseGuards(AgentAuthGuard)
  @ApiOk(customerOpenTicketsSchema)
  @ApiProblems(401, 403, 404, 500)
  async customerOpenTickets(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<CustomerOpenTickets> {
    return orProblem(await this.countOpenTickets.execute({ actor, ticketId: path.id }));
  }

  /**
   * ADR-0127 §4: who every reply to the customer goes in copy to (never the contact, who is its `To`). Every agent who reads the ticket gets the count; only the members of
   * its owner help desk team also get `participants` (addresses, in arrival order, named when a contact of the product), absent for anyone else (ADR-0057 §3). A ticket that
   * is not an e-mail one has nobody in copy. Personal data: never cached (`no-store`). 404 to whoever does not read the ticket, as `GET /v1/tickets/:id`.
   */
  @Get(':id/participants')
  @UseGuards(AgentAuthGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(ticketParticipantsSchema)
  @ApiProblems(401, 403, 404, 500)
  async participants(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TicketParticipants> {
    return participantsToWire(orProblem(await this.getTicketParticipants.execute({ actor, ticketId: path.id })));
  }

  /**
   * ADR-0141 §8: the help desk adds addresses to the copy of an e-mail ticket and removes any of them: the members of the ticket's owner help desk team, as for replying to the
   * customer (golden rule 1, decided in the use case). A change, never the whole copy; adding an address that is there or removing one that is not changes nothing. The addresses
   * travel in the body, never the path, and are never logged. Nothing is sent: the next reply goes out with the new copy. Answers the copy as `GET :id/participants` does, never
   * cached (`no-store`). 403 `PARTICIPANT_CHANGE_NOT_ALLOWED` to one who reads the ticket and may not; 404 to whoever does not read it; 409 `TICKET_HAS_NO_EMAIL_CONVERSATION` for a ticket
   * that is not an e-mail one; 422 `PARTICIPANT_IS_CONTACT`, `PARTICIPANT_IS_SUPPORT_MAILBOX`, `INVALID_PARTICIPANT_ADDRESS` or `PARTICIPANT_LIMIT_REACHED` (past the 50 a copy holds).
   */
  @Patch(':id/participants')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(ticketParticipantsSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeParticipants(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketParticipantsRequestSchema }) body: ChangeTicketParticipantsRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketParticipants> {
    return participantsToWire(orProblem(await this.changeTicketParticipants.execute({ actor, ticketId: path.id, add: body.add, remove: body.remove })));
  }

  /**
   * "Cambiar estado" (docs/04): an agent that sees the ticket moves it to another status, if the workflow of the version it runs on has that
   * edge, the conditions of the edge hold for them and its validators pass. The status is asked for by id (golden rule 5). 409 when it is not a
   * transition the version has, when a validator refuses it or when the ticket cannot change (CLOSED, discarded); 403 when the conditions do
   * not hold; 404 to whoever does not see the ticket. ADR-0110 §3: a move to a SOLVED or CLOSED category while the ticket has open dependencies
   * on other products is 409 `TICKET_HAS_OPEN_DEPENDENCIES` with the `openDependencies`, unless the body carries `confirmOpenDependencies: true`.
   */
  @Post(':id/transitions')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketTransitionSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  @ApiResponse({ status: 409, description: 'Conflict', standardSchema: z.union([problemDetailsSchema, ticketHasOpenDependenciesProblemSchema]) })
  async transition(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: transitionTicketRequestSchema }) body: TransitionTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketTransition> {
    return orProblem(
      await this.transitionTicket.execute({ actor, ticketId: path.id, toStatusId: body.statusId, ...(body.confirmOpenDependencies === true && { confirmOpenDependencies: true }) }),
    );
  }

  /**
   * ADR-0024: the members of the owner team discard a ticket that is spam, an automatic mail or not a request for support, with one of three
   * reasons. It leaves every workflow, is never deleted and the customer is not told. 409 when somebody worked on it (it is not in a status of
   * category NEW) or an agent answered it in public, or when it is already discarded; 403 to one who sees the ticket and may not (a supervisor
   * outside the team); 404 to whoever does not see it.
   */
  @Post(':id/discard')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketDiscardSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async discard(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: discardTicketRequestSchema }) body: DiscardTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketDiscard> {
    const { reason, discardedAt } = orProblem(await this.discardTicket.execute({ actor, ticketId: path.id, reason: body.reason }));
    return { reason, discardedAt: iso(discardedAt) };
  }

  /**
   * ADR-0024: the same people give a discarded ticket back to the workflow, within 30 days of the discard: to the NEW status it had, or to the
   * product's default NEW status if that one was archived since. 200 answers the status it is in. 409 when it is not discarded or the 30 days
   * are over, or when the status it had was archived and the product takes no tickets; 403 and 404 as for the discard.
   */
  @Post(':id/restore')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketTransitionSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async restore(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TicketTransition> {
    return orProblem(await this.restoreTicket.execute({ actor, ticketId: path.id }));
  }

  /**
   * ADR-0095: the help desk that owns a ticket that reached the wrong product moves it to another product of the organization. The origin is discarded as MOVED
   * (never restorable) and a linked ticket opens in the destination, with a number of its own, the conversation the customer saw, the internal notes named in
   * `noteIds` and the reason as an internal note in both. 200 answers both ids and the new number; moving it again to the same product answers the same ticket
   * and writes nothing. 404 `TICKET_NOT_FOUND` to whoever does not see the ticket and `PRODUCT_NOT_FOUND` for a destination that is not a product of the
   * organization; 403 `TICKET_MOVE_NOT_ALLOWED` to one who sees it outside its help desk; 409 `TICKET_NOT_MOVABLE` with its `reason` (`PENDING_TRIAGE`,
   * `DISCARDED`, `SOLVED`, `CLOSED`, `SAME_PRODUCT`, `OPEN_ESCALATIONS`, `REPLY_PENDING`, `DESTINATION_HAS_NO_MAILBOX`), `PRODUCT_NOT_ACCEPTING_TICKETS` and
   * `CONCURRENT_MODIFICATION`; 422 `VALIDATION_FAILED` (also a note that is not an agent's note of the ticket, an `errors[]` entry for `noteIds` only),
   * `INVALID_TICKET_DATA` and `TOPIC_NOT_AVAILABLE`. No problem repeats a value of the request.
   */
  @Post(':id/product-move')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketMovedToProductSchema, { description: 'The ticket was moved, or had been moved to that product before: the ticket of the destination is answered' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async moveToProduct(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: moveTicketToProductRequestSchema }) body: MoveTicketToProductRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketMovedToProduct> {
    const moved = orProblem(
      await this.moveTicketToProduct.execute({
        actor,
        ticketId: path.id,
        productId: body.productId,
        reason: body.reason,
        ...(body.topicId === undefined ? {} : { topicId: body.topicId }),
        ...(body.noteIds === undefined ? {} : { noteIds: body.noteIds }),
        ...(body.expectedVersion === undefined ? {} : { expectedVersion: body.expectedVersion }),
      }),
    );
    return { fromTicketId: moved.fromTicketId, toTicketId: moved.ticketId, number: moved.number };
  }

  /**
   * ADR-0035 section 5: an agent who may add an internal note to the ticket makes a NEW ticket of one PUBLIC message of the customer ("oh, and this other thing
   * happens too"): same product, contact and source, the current help desk as owner, the body copied as its first message and `origin` naming this ticket and the
   * message. The original does not change. 201 answers the ticket that was made; the same message split again answers the first ticket with 200 and writes
   * nothing. 422 when the message is an internal note or not the customer's; 404 when it is not a message of this ticket (or the ticket is not the agent's to see);
   * 409 for a discarded ticket or a product that takes no tickets.
   *
   * ADR-0095 §10: an optional body names another product of the organization to open the new ticket in, with the reason (required then) and an active topic
   * of it: only the ticket's owner help desk does so (403 `SPLIT_NOT_ALLOWED`), 404 for a product outside the organization, 409 `TICKET_NOT_MOVABLE`
   * (`DESTINATION_HAS_NO_MAILBOX`) for an e-mail ticket to a product without a usable mailbox. No problem repeats a value of the request.
   */
  @Post(':id/messages/:messageId/split')
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketOpenedSchema, { status: 201, description: 'The ticket was made from the message' })
  @ApiOk(ticketOpenedSchema, { status: 200, description: 'The message had been split before: the ticket of that split is answered and nothing was written' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  @ApiBody({ required: false }) // ADR-0095 §10: no body is today's split, as before the destination product existed
  async split(
    @Param({ schema: messagePath }) path: MessagePath,
    @Body({ schema: splitTicketRequestSchema }) body: SplitTicketRequest,
    @CurrentActor() actor: AgentActorRef,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ): Promise<TicketOpened> {
    const made = orProblem(
      await this.splitTicket.execute({
        actor,
        ticketId: path.id,
        messageId: path.messageId,
        ...(body?.productId === undefined ? {} : { productId: body.productId }),
        ...(body?.topicId === undefined ? {} : { topicId: body.topicId }),
        ...(body?.reason === undefined ? {} : { reason: body.reason }),
      }),
    );
    response.status(made.created ? 201 : 200);
    return { id: made.ticketId, number: made.number };
  }

  /** An agent that sees the ticket leaves an INTERNAL note on it, with the files they uploaded for it (ADR-0049: as internal as the note). */
  @Post(':id/notes')
  @UseGuards(AgentAuthGuard)
  @ApiOk(messageCreatedSchema, { status: 201 })
  @ApiProblems(401, 403, 404, 409, 413, 422, 500)
  async addNote(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: noteRequestSchema }) body: NoteRequest, @CurrentActor() actor: AgentActorRef): Promise<MessageCreated> {
    const { messageId } = orProblem(await this.addInternalNote.execute({ actor, ticketId: path.id, body: body.body, bodyFormat: 'MARKDOWN', ...(body.attachmentIds === undefined ? {} : { attachmentIds: body.attachmentIds }) }));
    return { id: messageId };
  }
}
