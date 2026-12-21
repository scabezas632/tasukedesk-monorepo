import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  assignEscalationRequestSchema,
  escalationChangeSchema,
  escalationInformationRequestedSchema,
  escalationNoteCreatedSchema,
  escalationNoteRequestSchema,
  escalationQueueSchema,
  escalationSchema,
  escalationStateCountsQuerySchema,
  escalationStateCountsSchema,
  escalationTicketLinkedSchema,
  escalationTicketUnlinkedSchema,
  linkEscalationTicketRequestSchema,
  listEscalationsQuerySchema,
  provideEscalationInformationRequestSchema,
  redirectEscalationRequestSchema,
  requestEscalationInformationRequestSchema,
  resolveEscalationRequestSchema,
  returnEscalationRequestSchema,
} from '@tasuke/contracts';
import type {
  AssignEscalationRequest,
  Escalation,
  EscalationChange,
  EscalationInformationRequested,
  EscalationNoteCreated,
  EscalationNoteRequest,
  EscalationQueue,
  EscalationStateCounts,
  EscalationStateCountsQuery,
  EscalationTicketLinked,
  EscalationTicketUnlinked,
  LinkEscalationTicketRequest,
  ListEscalationsQuery,
  ProvideEscalationInformationRequest,
  RedirectEscalationRequest,
  RequestEscalationInformationRequest,
  ResolveEscalationRequest,
  ReturnEscalationRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import {
  AddEscalationNote,
  AssignEscalation,
  ProvideEscalationInformation,
  RedirectEscalation,
  ReleaseEscalation,
  RequestEscalationInformation,
  ResolveEscalation,
  ReturnEscalation,
  TakeEscalation,
} from '../../application/escalation-actions.js';
import { CountEscalationQueuesByState, GetEscalation, ListEscalationQueues } from '../../application/escalation-queries.js';
import { LinkTicketToEscalation } from '../../application/link-ticket-to-escalation.js';
import { UnlinkTicketFromEscalation } from '../../application/unlink-ticket-from-escalation.js';
import { escalationToWire, orderOf, slaFiltersOf, summaryToWire } from './escalation-wire.js';

/** The id of an escalation in a path: any text up to a bound; what is not an escalation's id is "not found" (404), like an id that does not exist. */
const escalationPath = z.object({ id: z.string().min(1).max(100) });
type EscalationPath = z.infer<typeof escalationPath>;
/** An escalation and one of its tickets in a path: what is not a ticket's id is "not found" (404), like a ticket the caller does not see. */
const escalationTicketPath = z.object({ id: z.string().min(1).max(100), ticketId: z.string().min(1).max(100) });
type EscalationTicketPath = z.infer<typeof escalationTicketPath>;

/**
 * Escalations over HTTP (ADR-0055, docs/04): an adapter that translates a request into a command with an identified agent (golden rule 3) and an `Err` into a
 * problem. The agent guard authenticates; the use cases authorize, with the same rules Slack will use: 404 to whoever may not read the escalation, 403 to whoever
 * reads it and may not do this, 409 when its state does not allow it. Commands answer 200 with the state the escalation is in now.
 */
@Controller({ path: 'escalations', version: '1' })
@UseGuards(AgentAuthGuard)
export class EscalationsController {
  constructor(
    private readonly takeEscalation: TakeEscalation,
    private readonly assignEscalation: AssignEscalation,
    private readonly releaseEscalation: ReleaseEscalation,
    private readonly requestInformation: RequestEscalationInformation,
    private readonly provideInformation: ProvideEscalationInformation,
    private readonly resolveEscalation: ResolveEscalation,
    private readonly returnEscalation: ReturnEscalation,
    private readonly redirectEscalation: RedirectEscalation,
    private readonly addNote: AddEscalationNote,
    private readonly linkTicket: LinkTicketToEscalation,
    private readonly unlinkTicket: UnlinkTicketFromEscalation,
    private readonly getEscalation: GetEscalation,
    private readonly listEscalationQueues: ListEscalationQueues,
    private readonly countEscalationQueues: CountEscalationQueuesByState,
  ) {}

  /**
   * ADR-0055 §1, ADR-0129 §6: the queue of a team (`teamId`), or, without it, of every team the agent may read in `productId` (422 naming `productId` without
   * either): the escalations at them now, in every state unless `state` says one of the five, `open` or `closed`. The open ones first, the nearest due of a running
   * level clock first, then newest first; then the closed ones, the most recently closed first. A team's members and the product's supervisors; 403 for anyone else.
   * `assignee=me` (ADR-0134 §1): only the escalations the agent holds on the current leg, assigned or taken, with the same scope and order.
   */
  @Get()
  @ApiOk(escalationQueueSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listEscalationsQuerySchema }) query: ListEscalationsQuery, @CurrentActor() actor: AgentActorRef): Promise<EscalationQueue> {
    const page = orProblem(await this.listEscalationQueues.execute({ actor, teamId: query.teamId, productId: query.productId, state: query.state ?? 'all', assignee: query.assignee, ...slaFiltersOf(query), ...orderOf(query), limit: query.limit, cursor: query.cursor }));
    return { items: page.items.map(summaryToWire), nextCursor: page.nextCursor };
  }

  /**
   * ADR-0129 §6: how many escalations the queue of `GET /v1/escalations` has in each state with the same filters (the same scope, in the query), each capped at 1000
   * (`capped`). `states` (names separated by commas) counts only those; without it, the five, in the order of the lifecycle. Nothing of an escalation is answered.
   * Declared before `:id`, which would otherwise take `state-counts` as an id.
   */
  @Get('state-counts')
  @ApiOk(escalationStateCountsSchema)
  @ApiProblems(401, 403, 422, 500)
  async stateCounts(@Query({ schema: escalationStateCountsQuerySchema }) query: EscalationStateCountsQuery, @CurrentActor() actor: AgentActorRef): Promise<EscalationStateCounts> {
    return orProblem(await this.countEscalationQueues.execute({ actor, teamId: query.teamId, productId: query.productId, state: query.state, states: query.states?.split(','), assignee: query.assignee, ...slaFiltersOf(query) }));
  }

  /** One escalation with its texts: the help desk that owns the ticket, the team it is at and the product's supervisors. Anyone else gets a 404. */
  @Get(':id')
  @ApiOk(escalationSchema)
  @ApiProblems(401, 404, 500)
  async get(@Param({ schema: escalationPath }) path: EscalationPath, @CurrentActor() actor: AgentActorRef): Promise<Escalation> {
    return escalationToWire(orProblem(await this.getEscalation.execute({ actor, escalationId: path.id })));
  }

  /** "Tomar": any member of the team it is at. */
  @Post(':id/take')
  @HttpCode(200)
  @ApiOk(escalationChangeSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async take(@Param({ schema: escalationPath }) path: EscalationPath, @CurrentActor() actor: AgentActorRef): Promise<EscalationChange> {
    return orProblem(await this.takeEscalation.execute({ actor, escalationId: path.id }));
  }

  /**
   * "Asignar" (ADR-0071 §2, §8): a member of the team it is at, or a SUPERVISOR or more of the product, chooses who holds it among the active members of that
   * team (422 `ASSIGNEE_NOT_IN_TEAM` otherwise); the help desk gets a 403. Assigning it to who holds it changes nothing.
   */
  @Put(':id/assignee')
  @ApiOk(escalationChangeSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async assign(@Param({ schema: escalationPath }) path: EscalationPath, @Body({ schema: assignEscalationRequestSchema }) body: AssignEscalationRequest, @CurrentActor() actor: AgentActorRef): Promise<EscalationChange> {
    return orProblem(await this.assignEscalation.execute({ actor, escalationId: path.id, agentId: body.agentId }));
  }

  /** "Soltar" (ADR-0071 §9): the same people let go of who holds it, back to the queue of the same team, untaken (409 when nobody holds it or once closed). */
  @Post(':id/release')
  @HttpCode(200)
  @ApiOk(escalationChangeSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async release(@Param({ schema: escalationPath }) path: EscalationPath, @CurrentActor() actor: AgentActorRef): Promise<EscalationChange> {
    return orProblem(await this.releaseEscalation.execute({ actor, escalationId: path.id }));
  }

  /** "Solicitar información" (ADR-0055 §4): the team asks the help desk, never the customer. */
  @Post(':id/request-information')
  @HttpCode(200)
  @ApiOk(escalationInformationRequestedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async request(
    @Param({ schema: escalationPath }) path: EscalationPath,
    @Body({ schema: requestEscalationInformationRequestSchema }) body: RequestEscalationInformationRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<EscalationInformationRequested> {
    return orProblem(await this.requestInformation.execute({ actor, escalationId: path.id, question: body.question }));
  }

  /** "Responder a la derivación" (ADR-0055 §4): the help desk that owns the ticket answers. */
  @Post(':id/provide-information')
  @HttpCode(200)
  @ApiOk(escalationChangeSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async provide(
    @Param({ schema: escalationPath }) path: EscalationPath,
    @Body({ schema: provideEscalationInformationRequestSchema }) body: ProvideEscalationInformationRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<EscalationChange> {
    return orProblem(await this.provideInformation.execute({ actor, escalationId: path.id, answer: body.answer }));
  }

  /** "Resolver": the agent who took it, or a SUPERVISOR of the team it is at, with a resolution note. */
  @Post(':id/resolve')
  @HttpCode(200)
  @ApiOk(escalationChangeSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async resolve(@Param({ schema: escalationPath }) path: EscalationPath, @Body({ schema: resolveEscalationRequestSchema }) body: ResolveEscalationRequest, @CurrentActor() actor: AgentActorRef): Promise<EscalationChange> {
    return orProblem(await this.resolveEscalation.execute({ actor, escalationId: path.id, resolution: body.resolution }));
  }

  /** "Devolver a mesa de ayuda" (ADR-0055 §2): terminal, with a reason. */
  @Post(':id/return')
  @HttpCode(200)
  @ApiOk(escalationChangeSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async return(@Param({ schema: escalationPath }) path: EscalationPath, @Body({ schema: returnEscalationRequestSchema }) body: ReturnEscalationRequest, @CurrentActor() actor: AgentActorRef): Promise<EscalationChange> {
    return orProblem(await this.returnEscalation.execute({ actor, escalationId: path.id, reason: body.reason }));
  }

  /** "Redirigir" (ADR-0004, ADR-0055 §3): to another team of level 2 or more of the product, twice at most (409 `REDIRECT_LIMIT_REACHED`). */
  @Post(':id/redirect')
  @HttpCode(200)
  @ApiOk(escalationChangeSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async redirect(@Param({ schema: escalationPath }) path: EscalationPath, @Body({ schema: redirectEscalationRequestSchema }) body: RedirectEscalationRequest, @CurrentActor() actor: AgentActorRef): Promise<EscalationChange> {
    return orProblem(await this.redirectEscalation.execute({ actor, escalationId: path.id, teamId: body.teamId, reason: body.reason }));
  }

  /** A note of the team it is at or of the help desk that owns the ticket (ADR-0056 §1), on an open escalation. */
  @Post(':id/notes')
  @ApiOk(escalationNoteCreatedSchema, { status: 201 })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async note(@Param({ schema: escalationPath }) path: EscalationPath, @Body({ schema: escalationNoteRequestSchema }) body: EscalationNoteRequest, @CurrentActor() actor: AgentActorRef): Promise<EscalationNoteCreated> {
    return orProblem(await this.addNote.execute({ actor, escalationId: path.id, body: body.body }));
  }

  /**
   * "Vincular a una derivación existente" (ADR-0066 §6): the help desk that owns the ticket links it to an open escalation of its product; for the ticket it is
   * the same as escalating it there. A ticket linked already answers `linked: false` and changes nothing. 409 `TICKET_NOT_LINKABLE` names the reason.
   */
  @Post(':id/tickets')
  @HttpCode(200)
  @ApiOk(escalationTicketLinkedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async link(@Param({ schema: escalationPath }) path: EscalationPath, @Body({ schema: linkEscalationTicketRequestSchema }) body: LinkEscalationTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<EscalationTicketLinked> {
    return orProblem(await this.linkTicket.execute({ actor, escalationId: path.id, ticketId: body.ticketId }));
  }

  /**
   * "Desvincular" (ADR-0066 §5): the same people, on an open escalation; for the ticket it is as if the escalation closed without being resolved. A ticket that
   * is not linked answers `unlinked: false`; the origin ticket is never unlinked (409 `TICKET_NOT_UNLINKABLE`, `ORIGIN`).
   */
  @Delete(':id/tickets/:ticketId')
  @HttpCode(200)
  @ApiOk(escalationTicketUnlinkedSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async unlink(@Param({ schema: escalationTicketPath }) path: EscalationTicketPath, @CurrentActor() actor: AgentActorRef): Promise<EscalationTicketUnlinked> {
    return orProblem(await this.unlinkTicket.execute({ actor, escalationId: path.id, ticketId: path.ticketId }));
  }
}
