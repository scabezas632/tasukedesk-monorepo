import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { LinearConnectionRepository } from '../domain/linear-connection.repository.js';
import type { LinearProductLinkRepository } from '../domain/linear-product-link.repository.js';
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
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>;
  readonly logger: AppLogger;
}

type IssueView = OpenedLinearIssue['issue'];

/** What «Crear issue en Linear» answers: the ticket's issue, whether this request created it, and the previous issue of a moved ticket (as GET answers it). */
export type RequestedLinearIssue = OpenedLinearIssue & { readonly previous: IssueView | null };

/**
 * ADR-0124 §2, «Crear issue en Linear»: an agent who may work the ticket asks for its Linear issue, for a ticket opened before its product was linked. The
 * ticketing context decides who works it (golden rule 9); a VIEWER who only reads it is refused, and an agent who may not see it is told it does not exist.
 * The issue comes from `OpenLinearIssue`, the path of the automatic one, so asking again (or while the task runs) never makes a second issue: the ticket's
 * issue is answered instead (`created: false`). It is created now, not queued, so the panel shows the issue at once, or why it could not be created.
 *
 * The previous issue (ADR-0124 §8) comes from the same reading that authorized the request, looked up next to the creation: the ticket is never read a second
 * time. It is only shown, so a failure to read it never fails a request whose issue exists: it answers `previous: null` and logs
 * `linear_previous_issue_not_read` with the error's name, never its message (a store error can echo stored values); the panel's next read (GET) shows it again.
 */
export class RequestLinearIssue {
  constructor(private readonly deps: RequestLinearIssueDeps) {}

  async execute(command: LinearTicketIssueQuery): Promise<Result<RequestedLinearIssue, OpenLinearIssueError | LinearIssueNotAllowedError>> {
    const reading = await this.deps.access.readingOf(command.actor, command.ticketId);
    if (reading.level === 'NONE') return Err(new TicketNotFoundError());
    if (reading.level === 'READS') return Err(new LinearIssueNotAllowedError());
    const [opened, previous] = await Promise.all([this.deps.open.execute({ actor: command.actor, ticketId: command.ticketId }), this.previousOf(command.ticketId, reading.movedFromTicketId)]);
    return opened.isErr() ? opened : Ok({ ...opened.unwrap(), previous });
  }

  private async previousOf(ticketId: string, movedFromTicketId: string | null): Promise<IssueView | null> {
    try {
      return await previousIssueOf(this.deps.ticketIssues, movedFromTicketId);
    } catch (error) {
      this.deps.logger.warn('linear_previous_issue_not_read', { ticketId, errorName: error instanceof Error ? error.name : 'Unknown' });
      return null;
    }
  }
}

/** The detached issue of the ticket a move opened this one from (ADR-0124 §8): its identifier and address only, never Linear's id; `null` for none. */
async function previousIssueOf(ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>, movedFromTicketId: string | null): Promise<IssueView | null> {
  if (movedFromTicketId === null) return null;
  const found = await ticketIssues.findByTicket(movedFromTicketId);
  const detached = found.isSome() ? found.unwrap().detachedIssue : undefined;
  return detached === undefined ? null : { identifier: detached.identifier, url: detached.url };
}

/**
 * `previous`: the detached issue of the ticket a move opened this one from (ADR-0124 §8), shown above the ticket's own; `null` for none. `creatable`: whether
 * «Crear issue en Linear» can make the ticket's issue now (it has none, was not moved away, its data are not frozen, and its product is linked to the connected workspace); the panel
 * cannot read the product's link, which is its PRODUCT_ADMIN's. Who may ask is still decided when they ask.
 */
interface IssueExtras {
  readonly previous: IssueView | null;
  readonly creatable: boolean;
}
export type LinearTicketIssueState = ({ readonly linked: true; readonly issue: IssueView } & IssueExtras) | ({ readonly linked: false; readonly issue: null } & IssueExtras);

export interface GetLinearTicketIssueDeps {
  readonly access: LinearTicketAccess;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly connections: Pick<LinearConnectionRepository, 'find'>;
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
    const [found, previous] = await Promise.all([this.deps.ticketIssues.findByTicket(query.ticketId), previousIssueOf(this.deps.ticketIssues, reading.movedFromTicketId)]);
    const own = found.isSome() ? found.unwrap() : undefined;
    const created = own?.created;
    if (created !== undefined) return Ok({ linked: true, issue: { identifier: created.identifier, url: created.url }, previous, creatable: false });
    const creatable = reading.frozen !== true && own?.status !== 'DETACHED' && own?.status !== 'REMOVED' && (await this.linkedNow(reading.productId));
    return Ok({ linked: false, issue: null, previous, creatable });
  }

  /**
   * The product's link is of the workspace the organization is connected to now, and that connection works (not REVOKED): the conditions `OpenLinearIssue`
   * checks that the panel cannot read.
   */
  private async linkedNow(productId: string | null): Promise<boolean> {
    if (productId === null) return false;
    const [link, found] = await Promise.all([this.deps.links.findByProduct(productId), this.deps.connections.find()]);
    if (link.isNone() || found.isNone()) return false;
    const connection = found.unwrap();
    return connection.status === 'CONNECTED' && link.unwrap().settings.workspaceId === connection.workspace.id;
  }
}
