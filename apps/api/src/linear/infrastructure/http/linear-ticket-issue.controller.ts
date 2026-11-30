import { Controller, Get, Header, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import { linearTicketIssueStateSchema } from '@tasuke/contracts';
import type { LinearTicketIssueState } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetLinearTicketIssue, RequestLinearIssue } from '../../application/linear-ticket-issue-requests.js';

const ticketPath = z.object({ ticketId: z.string().min(1).max(100) });

/** The status of the answer, set by the handler (201 created, 200 the ticket already had it). */
interface StatusSink {
  status(code: number): unknown;
}

/**
 * A ticket's Linear issue (ADR-0124 §2): read by whoever may read the ticket, and asked for («Crear issue en Linear») by an agent who may work it; the use cases
 * decide (golden rule 9). 404 `TICKET_NOT_FOUND` for a ticket the agent may not see; 403 `LINEAR_ISSUE_NOT_ALLOWED` for one they only read; 409
 * `LINEAR_PRODUCT_NOT_LINKED`, `LINEAR_NOT_CONNECTED` or `LINEAR_CONNECTION_REVOKED` without a link or a working connection; 503 `LINEAR_UNAVAILABLE` while
 * Linear cannot be asked, 502 for an answer it did not mean.
 */
@Controller({ path: 'tickets/:ticketId/linear-issue', version: '1' })
@UseGuards(AgentAuthGuard)
export class LinearTicketIssueController {
  constructor(
    private readonly getIssue: GetLinearTicketIssue,
    private readonly requestIssue: RequestLinearIssue,
  ) {}

  /** The ticket's issue, or `linked: false` while it has none. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearTicketIssueStateSchema, { description: 'The Linear issue of the ticket' })
  @ApiProblems(401, 404, 500)
  async read(@Param({ schema: ticketPath }) path: z.infer<typeof ticketPath>, @CurrentActor() actor: AgentActorRef): Promise<LinearTicketIssueState> {
    return orProblem(await this.getIssue.execute({ actor, ticketId: path.ticketId }));
  }

  /** Creates the ticket's issue in its product's Linear team (201), or answers the one it already has (200): never a second issue. */
  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearTicketIssueStateSchema, { status: 201, description: 'The Linear issue created for the ticket' })
  @ApiOk(linearTicketIssueStateSchema, { description: 'The Linear issue the ticket already had' })
  @ApiProblems(401, 403, 404, 409, 500, 502, 503)
  async create(@Param({ schema: ticketPath }) path: z.infer<typeof ticketPath>, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: StatusSink): Promise<LinearTicketIssueState> {
    const opened = orProblem(await this.requestIssue.execute({ actor, ticketId: path.ticketId }));
    if (!opened.created) response.status(200);
    // The projection of GET: the identifier and the address only, whatever the use case's issue carries (never Linear's id). The previous issue comes from the
    // request's own reading of the ticket (no second read after creating); when it could not be read it is `null` here, and GET shows it again.
    const { previous } = opened;
    return { linked: true, issue: { identifier: opened.issue.identifier, url: opened.issue.url }, previous: previous === null ? null : { identifier: previous.identifier, url: previous.url }, creatable: false };
  }
}
