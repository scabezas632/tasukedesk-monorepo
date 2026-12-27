import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import {
  InvalidTicketDataError,
  TicketNotDiscardableError,
  TicketNotFoundError,
  TicketNotRestorableError,
  TicketRelationNotAllowedError,
  TicketsOfSeveralProductsError,
} from '../domain/ticketing.errors.js';
import type { AssignTicket } from './assign-ticket.js';
import type { ChangeTicketBulletin } from './change-ticket-bulletin.js';
import type { ChangeTicketPriority } from './change-ticket-priority.js';
import type { ChangeTicketTopic } from './change-ticket-topic.js';
import type { DiscardTicket } from './discard-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import type { RelateTickets } from './relate-tickets.js';
import type { RestoreDiscardedTicket } from './restore-discarded-ticket.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { changeOutcomeOf, MoveTicketToCategory, refusedChange } from './move-ticket-to-category.js';
import type { CategoryTargetCache, TicketChangeResult } from './move-ticket-to-category.js';
import type { TransitionTicket } from './transition-ticket.js';

/** ADR-0084 §2: a bulk action takes at most this many tickets. */
export const MAX_BULK_ACTION_TICKETS = 100;

/** ADR-0084 §1: the one thing a bulk action does to every selected ticket. The values arrive as the caller typed them; each use case checks its own. */
export type TicketBulkAction =
  | { readonly type: 'ASSIGN'; readonly agentId: string | null }
  | { readonly type: 'SET_PRIORITY'; readonly priority: string }
  | { readonly type: 'SET_TOPIC'; readonly topicId: string }
  | { readonly type: 'SET_STATUS_CATEGORY'; readonly category: StatusCategory }
  | { readonly type: 'RELATE'; readonly mainTicketId: string }
  | { readonly type: 'DISCARD'; readonly reason: string }
  | { readonly type: 'RESTORE' }
  | { readonly type: 'LINK_BULLETIN'; readonly bulletinId: string };

export interface ApplyTicketBulkActionCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  /** The tickets the agent selected, each once, 1 to `MAX_BULK_ACTION_TICKETS`. */
  readonly ticketIds: readonly string[];
  readonly action: TicketBulkAction;
  readonly correlationId?: string;
}

/** What became of one ticket (ADR-0084 §4): `refusal` is the code (and the reason, when the single change's problem names one) that refused it. */
export type TicketBulkResult = TicketChangeResult;

export type ApplyTicketBulkActionError = InvalidTicketDataError | TicketsOfSeveralProductsError;

/** The use cases of a single change a bulk action runs, one ticket at a time. */
export interface TicketBulkActionDeps {
  readonly tickets: TicketRepository;
  readonly statuses: StatusDirectory;
  readonly workflows: WorkflowDirectory;
  readonly access: TicketAccessPolicy;
  /** Where a fault of one ticket is reported, by ids only (golden rule 7). */
  readonly logger: AppLogger;
  readonly assign: Pick<AssignTicket, 'execute'>;
  readonly changePriority: Pick<ChangeTicketPriority, 'execute'>;
  readonly changeTopic: Pick<ChangeTicketTopic, 'execute'>;
  readonly changeBulletin: Pick<ChangeTicketBulletin, 'execute'>;
  readonly transition: Pick<TransitionTicket, 'execute'>;
  readonly relate: Pick<RelateTickets, 'execute'>;
  readonly discard: Pick<DiscardTicket, 'execute'>;
  readonly restore: Pick<RestoreDiscardedTicket, 'execute'>;
}

const refused = refusedChange;
const outcomeOf = changeOutcomeOf;

/**
 * Product decision (2026-10-23): a discard of a discarded ticket and a restore of one that is not discarded change nothing. The use cases refuse them only
 * after whoever does not see the ticket or may not discard it was refused, so reading them as unchanged tells nothing to someone who cannot act.
 */
const alreadyDiscarded = (error: DomainError): boolean => error instanceof TicketNotDiscardableError && error.reason === 'ALREADY_DISCARDED';
const notDiscarded = (error: DomainError): boolean => error instanceof TicketNotRestorableError && error.reason === 'NOT_DISCARDED';

/** What a ticket whose change failed unexpectedly (a fault, not a refusal) is reported as: the others go on, and what changed stays changed. */
export const INTERNAL_ERROR_CODE = 'INTERNAL_ERROR';

/**
 * "Edición masiva" (ADR-0084): one action on the tickets an agent selected, each ticket through the use case of a single change, in its OWN unit of work, one
 * after the other, so that who may, the order of the refusals, the no-op and every side effect (the event, the Slack thread, the notification, the SLA) are
 * those of changing it alone. What one ticket refuses does not stop the others: each is reported as changed, unchanged or refused with its code (§4).
 *
 * The whole action is refused only for what does not depend on each ticket: no ticket, more than 100, one twice, a value that is not an id, a main ticket
 * outside the selection, or tickets the actor SEES of more than one product (§2; a bulletin may have those of several, ADR-0173 §5). A ticket the actor does
 * not see weighs nothing in that check and is reported as not found, the same as an id that does not exist, so the action reveals neither that it exists nor
 * its product.
 *
 * - `SET_STATUS_CATEGORY` (§3): the target of each ticket is the one active status of that category an edge of its own workflow version reaches from its
 *   status; none or several is refused with its own code, a ticket already in the category is unchanged. The refusals `TransitionTicket` gives before it reads
 *   the workflow (not found, not allowed, not modifiable) come first, in its order; the conditions and validators are its own.
 * - `RELATE`: every other selected ticket is related with the main one, directly (ADR-0076 §1), each pair as `RelateTickets` would from that ticket. The main
 *   ticket is changed when any relation was made, refused as the single relate would refuse it (not found, not allowed), and unchanged otherwise.
 */
export class ApplyTicketBulkAction {
  private readonly mover: MoveTicketToCategory;

  constructor(private readonly deps: TicketBulkActionDeps) {
    this.mover = new MoveTicketToCategory(deps);
  }

  async execute(command: ApplyTicketBulkActionCommand): Promise<Result<readonly TicketBulkResult[], ApplyTicketBulkActionError>> {
    const ticketIds = command.ticketIds.map((id) => canonicalUuid(id));
    if (ticketIds.length === 0 || ticketIds.length > MAX_BULK_ACTION_TICKETS || new Set(ticketIds).size !== ticketIds.length) return Err(new InvalidTicketDataError('ticketIds'));
    if (ticketIds.some((id) => id === undefined)) return Err(new InvalidTicketDataError('ticketIds'));
    const ids = ticketIds as readonly string[];
    const mainTicketId = command.action.type === 'RELATE' ? canonicalUuid(command.action.mainTicketId) : undefined;
    if (command.action.type === 'RELATE' && (mainTicketId === undefined || !ids.includes(mainTicketId))) return Err(new InvalidTicketDataError('mainTicketId'));

    const visible = (await this.deps.tickets.findByIds(ids)).filter((ticket) => this.deps.access.canRead(command.actor, ticket));
    if (command.action.type !== 'LINK_BULLETIN' && new Set(visible.map((ticket) => ticket.productId)).size > 1) return Err(new TicketsOfSeveralProductsError());

    const targets: CategoryTargetCache = new Map();
    const results = new Map<string, TicketBulkResult>();
    for (const ticketId of ids) {
      if (ticketId === mainTicketId) continue; // answered once the others are
      results.set(ticketId, await this.safelyApplyTo(ticketId, command, targets));
    }
    if (mainTicketId !== undefined) results.set(mainTicketId, this.mainTicketResult(mainTicketId, command.actor, visible, [...results.values()]));
    return Ok(ids.map((id) => results.get(id) as TicketBulkResult));
  }

  /**
   * A fault of one ticket (a store that fails, a bug) does not fail the request after other tickets changed: it is logged by ids and the ticket is reported as
   * `INTERNAL_ERROR`. Its own unit of work rolled back, so it changed nothing. A refusal, `ConcurrencyError` included, is a result and keeps its code.
   */
  private async safelyApplyTo(ticketId: string, command: ApplyTicketBulkActionCommand, targets: CategoryTargetCache): Promise<TicketBulkResult> {
    try {
      return await this.applyTo(ticketId, command, targets);
    } catch (error) {
      this.deps.logger.error('ticket_bulk_action_ticket_failed', { ticketId, action: command.action.type, fault: error instanceof Error ? error.name : 'unknown' });
      return { ticketId, outcome: 'REFUSED', refusal: { code: INTERNAL_ERROR_CODE } };
    }
  }

  private async applyTo(ticketId: string, command: ApplyTicketBulkActionCommand, targets: CategoryTargetCache): Promise<TicketBulkResult> {
    const { actor, action } = command;
    const base = { actor, ticketId, ...(command.correlationId !== undefined && { correlationId: command.correlationId }) };
    switch (action.type) {
      case 'ASSIGN':
        return outcomeOf(ticketId, await this.deps.assign.execute({ ...base, assigneeId: action.agentId }), (r) => r.changed);
      case 'SET_PRIORITY':
        return outcomeOf(ticketId, await this.deps.changePriority.execute({ ...base, priority: action.priority }), (r) => r.changed);
      case 'SET_TOPIC':
        return outcomeOf(ticketId, await this.deps.changeTopic.execute({ ...base, topicId: action.topicId }), (r) => r.changed);
      case 'SET_STATUS_CATEGORY':
        return this.mover.execute({ ...base, category: action.category }, targets);
      case 'RELATE':
        return outcomeOf(ticketId, await this.deps.relate.execute({ ...base, relatedTicketId: action.mainTicketId }), (r) => r.related);
      case 'DISCARD':
        return outcomeOf(ticketId, await this.deps.discard.execute({ ...base, reason: action.reason }), () => true, alreadyDiscarded);
      case 'RESTORE':
        return outcomeOf(ticketId, await this.deps.restore.execute(base), () => true, notDiscarded);
      case 'LINK_BULLETIN':
        return outcomeOf(ticketId, await this.deps.changeBulletin.execute({ ...base, bulletinId: action.bulletinId }), (r) => r.changed);
    }
  }

  /** The main ticket of a `RELATE`: refused as `loadRelatableTicket` refuses it, else changed when any relation was made. */
  private mainTicketResult(ticketId: string, actor: ActorRef, visible: readonly Ticket[], others: readonly TicketBulkResult[]): TicketBulkResult {
    const main = visible.find((ticket) => ticket.id === ticketId);
    if (main === undefined) return refused(ticketId, new TicketNotFoundError());
    if (!this.deps.access.canRelate(actor, main)) return refused(ticketId, new TicketRelationNotAllowedError());
    return { ticketId, outcome: others.some((result) => result.outcome === 'CHANGED') ? 'CHANGED' : 'UNCHANGED' };
  }
}
