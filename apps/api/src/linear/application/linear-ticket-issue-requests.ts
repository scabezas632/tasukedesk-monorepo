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

/**
 * `previous`: the detached issue of the ticket a move opened this one from (ADR-0124 §8), shown above the ticket's own; `null` for none. `creatable`: whether
 * «Crear issue en Linear» can make the ticket's issue now (it has none, was not moved away, and its product is linked to the connected workspace); the panel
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
    const [found, previous] = await Promise.all([this.deps.ticketIssues.findByTicket(query.ticketId), this.previousOf(reading.movedFromTicketId)]);
    const own = found.isSome() ? found.unwrap() : undefined;
    const created = own?.created;
    if (created !== undefined) return Ok({ linked: true, issue: { identifier: created.identifier, url: created.url }, previous, creatable: false });
    const creatable = own?.status !== 'DETACHED' && (await this.linkedNow(reading.productId));
    return Ok({ linked: false, issue: null, previous, creatable });
  }

  /** The product's link is of the workspace the organization is connected to now: the one condition `OpenLinearIssue` checks that the panel cannot read. */
  private async linkedNow(productId: string | null): Promise<boolean> {
    if (productId === null) return false;
    const [link, connection] = await Promise.all([this.deps.links.findByProduct(productId), this.deps.connections.find()]);
    return link.isSome() && connection.isSome() && link.unwrap().settings.workspaceId === connection.unwrap().workspace.id;
  }

  private async previousOf(movedFromTicketId: string | null): Promise<IssueView | null> {
    if (movedFromTicketId === null) return null;
    const found = await this.deps.ticketIssues.findByTicket(movedFromTicketId);
    const detached = found.isSome() ? found.unwrap().detachedIssue : undefined;
    return detached === undefined ? null : { identifier: detached.identifier, url: detached.url };
  }
}
