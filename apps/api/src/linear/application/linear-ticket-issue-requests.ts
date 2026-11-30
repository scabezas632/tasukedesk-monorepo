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

type IssueView = OpenedLinearIssue['issue'];

/** `previous`: the detached issue of the ticket a move opened this one from (ADR-0124 §8), shown above the ticket's own; `null` for none. */
export type LinearTicketIssueState =
  | { readonly linked: true; readonly issue: IssueView; readonly previous: IssueView | null }
  | { readonly linked: false; readonly issue: null; readonly previous: IssueView | null };

export interface GetLinearTicketIssueDeps {
  readonly access: LinearTicketAccess;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>;
}

/**
 * ADR-0124 §2: the ticket's Linear issue, for whoever may read the ticket; none while it has none or while it is still being created. A ticket a move opened
 * (ADR-0124 §8) also answers the issue its origin had, detached, when the agent may read the origin: its identifier and address only, never Linear's id.
 */
export class GetLinearTicketIssue {
  constructor(private readonly deps: GetLinearTicketIssueDeps) {}

  async execute(query: LinearTicketIssueQuery): Promise<Result<LinearTicketIssueState, TicketNotFoundError>> {
    const reading = await this.deps.access.readingOf(query.actor, query.ticketId);
    if (reading.level === 'NONE') return Err(new TicketNotFoundError());
    const [found, previous] = await Promise.all([this.deps.ticketIssues.findByTicket(query.ticketId), this.previousOf(reading.movedFromTicketId)]);
    const created = found.isSome() ? found.unwrap().created : undefined;
    return Ok(created === undefined ? { linked: false, issue: null, previous } : { linked: true, issue: { identifier: created.identifier, url: created.url }, previous });
  }

  private async previousOf(movedFromTicketId: string | null): Promise<IssueView | null> {
    if (movedFromTicketId === null) return null;
    const found = await this.deps.ticketIssues.findByTicket(movedFromTicketId);
    const detached = found.isSome() ? found.unwrap().detachedIssue : undefined;
    return detached === undefined ? null : { identifier: detached.identifier, url: detached.url };
  }
}
