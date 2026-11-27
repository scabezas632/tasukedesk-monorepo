import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import { LinearIssueNotAllowedError } from '../domain/linear.errors.js';
import type { OpenedLinearIssue, OpenLinearIssue, OpenLinearIssueError } from './open-linear-issue.js';
import type { LinearTicketAccess } from './ports/linear-ticket-access.js';

export interface LinearTicketIssueQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
}

export interface RequestLinearIssueDeps {
  readonly access: LinearTicketAccess;
  readonly open: Pick<OpenLinearIssue, 'execute'>;
}

/**
 * ADR-0124 §2, «Crear issue en Linear»: an agent who may work the ticket asks for its Linear issue, for a ticket opened before its product was linked. The
 * ticketing context decides who works it (golden rule 9); a VIEWER who only reads it is refused, and an agent who may not see it is told it does not exist.
 * The issue comes from `OpenLinearIssue`, the path of the automatic one, so asking again (or while the task runs) never makes a second issue: the ticket's
 * issue is answered instead (`created: false`). It is created now, not queued, so the panel shows the issue at once, or why it could not be created.
 */
export class RequestLinearIssue {
  constructor(private readonly deps: RequestLinearIssueDeps) {}

  async execute(command: LinearTicketIssueQuery): Promise<Result<OpenedLinearIssue, OpenLinearIssueError | LinearIssueNotAllowedError>> {
    const level = await this.deps.access.accessOf(command.actor, command.ticketId);
    if (level === 'NONE') return Err(new TicketNotFoundError());
    if (level === 'READS') return Err(new LinearIssueNotAllowedError());
    return this.deps.open.execute({ actor: command.actor, ticketId: command.ticketId });
  }
}

export type LinearTicketIssueState = { readonly linked: true; readonly issue: OpenedLinearIssue['issue'] } | { readonly linked: false; readonly issue: null };

export interface GetLinearTicketIssueDeps {
  readonly access: LinearTicketAccess;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>;
}

/** ADR-0124 §2: the ticket's Linear issue, for whoever may read the ticket; none while it has none or while it is still being created. */
export class GetLinearTicketIssue {
  constructor(private readonly deps: GetLinearTicketIssueDeps) {}

  async execute(query: LinearTicketIssueQuery): Promise<Result<LinearTicketIssueState, TicketNotFoundError>> {
    if ((await this.deps.access.accessOf(query.actor, query.ticketId)) === 'NONE') return Err(new TicketNotFoundError());
    const found = await this.deps.ticketIssues.findByTicket(query.ticketId);
    const created = found.isSome() ? found.unwrap().created : undefined;
    return Ok(created === undefined ? { linked: false, issue: null } : { linked: true, issue: { identifier: created.identifier, url: created.url } });
  }
}
