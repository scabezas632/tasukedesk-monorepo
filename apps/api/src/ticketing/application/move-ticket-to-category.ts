import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { NoTransitionToCategoryError, SeveralTransitionsToCategoryError } from '../domain/ticketing.errors.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { loadTicketToMove } from './transition-ticket.js';
import type { TransitionTicket } from './transition-ticket.js';

/**
 * What became of one change of one ticket (ADR-0084 §4, ADR-0085 §4): `refusal` is the code (and the reason, when the single change's problem names one) that
 * refused it. A bulk action reports it per ticket; an automation logs it per action.
 */
export interface TicketChangeResult {
  readonly ticketId: string;
  readonly outcome: 'CHANGED' | 'UNCHANGED' | 'REFUSED';
  readonly refusal?: { readonly code: string; readonly reason?: string };
}

export const refusedChange = (ticketId: string, error: DomainError): TicketChangeResult => {
  const reason = error.problemField?.reason;
  return { ticketId, outcome: 'REFUSED', refusal: { code: error.code, ...(reason !== undefined && { reason }) } };
};

/**
 * The outcome of a single change: its refusal, or whether it wrote anything (the use case says; a value it already had writes nothing). `alreadySo` names the
 * refusals that only say the ticket is already where the change puts it, which are reported as unchanged.
 */
export function changeOutcomeOf<T>(ticketId: string, result: Result<T, DomainError>, changed: (value: T) => boolean, alreadySo: (error: DomainError) => boolean = () => false): TicketChangeResult {
  if (result.isErr()) return alreadySo(result.unwrapErr()) ? { ticketId, outcome: 'UNCHANGED' } : refusedChange(ticketId, result.unwrapErr());
  return { ticketId, outcome: changed(result.unwrap()) ? 'CHANGED' : 'UNCHANGED' };
}

export interface MoveTicketToCategoryDeps {
  readonly tickets: TicketRepository;
  readonly statuses: StatusDirectory;
  readonly workflows: WorkflowDirectory;
  readonly access: TicketAccessPolicy;
  readonly transition: Pick<TransitionTicket, 'execute'>;
}

export interface MoveTicketToCategoryCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly category: StatusCategory;
  readonly correlationId?: string;
}

/** The active statuses of a category one edge of a workflow version reaches from a status, by `product|version|from|category`, for one caller's run. */
export type CategoryTargetCache = Map<string, Promise<readonly string[]>>;

/**
 * "Cambiar el estado por categoría" (ADR-0084 §3), shared by the bulk action and the automations (ADR-0085 §3): the target of the ticket is the one active
 * status of that category an edge of its own workflow version reaches from its status; none or several is refused with its own code, a ticket already in the
 * category is unchanged. The refusals `TransitionTicket` gives before it reads the workflow (not found, not allowed, not modifiable) come first, in its order;
 * the conditions and validators of the edge are its own (an automation takes only the edges that ask nothing of who moves, decision 3a of 2026-10-24).
 */
export class MoveTicketToCategory {
  constructor(private readonly deps: MoveTicketToCategoryDeps) {}

  /** `targets` caches the reachable statuses for the caller's run (tickets of one product mostly share a version); a fresh cache reads them again. */
  async execute(command: MoveTicketToCategoryCommand, targets: CategoryTargetCache = new Map()): Promise<TicketChangeResult> {
    const { actor, ticketId, category } = command;
    const loaded = await loadTicketToMove(this.deps.tickets, this.deps.access, actor, ticketId);
    if (loaded.isErr()) return refusedChange(ticketId, loaded.unwrapErr());
    const ticket = loaded.unwrap();
    const place = ticket.placeInWorkflow();
    if (place.isErr()) return refusedChange(ticketId, place.unwrapErr());
    const { statusId, statusCategory, workflowVersion } = place.unwrap();
    if (statusCategory === category) return { ticketId, outcome: 'UNCHANGED' };

    const reachable = await this.targetsOf(ticket.productId as string, workflowVersion, statusId, category, targets); // a ticket with a place has a product
    if (reachable.length === 0) return refusedChange(ticketId, new NoTransitionToCategoryError());
    if (reachable.length > 1) return refusedChange(ticketId, new SeveralTransitionsToCategoryError());
    const base = { actor, ticketId, ...(command.correlationId !== undefined && { correlationId: command.correlationId }) };
    return changeOutcomeOf(ticketId, await this.deps.transition.execute({ ...base, toStatusId: reachable[0] as string }), () => true);
  }

  /** A read that fails is forgotten, so the next ticket of the version reads it again instead of failing with it. */
  private targetsOf(productId: string, workflowVersion: number, fromStatusId: string, category: StatusCategory, targets: CategoryTargetCache): Promise<readonly string[]> {
    const key = `${productId}|${workflowVersion}|${fromStatusId}|${category}`;
    let found = targets.get(key);
    if (found === undefined) {
      found = this.readTargets(productId, workflowVersion, fromStatusId, category);
      found.catch(() => targets.delete(key));
      targets.set(key, found);
    }
    return found;
  }

  private async readTargets(productId: string, workflowVersion: number, fromStatusId: string, category: StatusCategory): Promise<readonly string[]> {
    const { statuses, workflows } = this.deps;
    const reachable: string[] = [];
    for (const statusId of await statuses.statusIdsOf(productId)) {
      if (statusId === fromStatusId) continue;
      const ofCategory = await statuses.categoryOf(productId, statusId);
      if (ofCategory.isNone() || ofCategory.unwrap() !== category) continue;
      const edge = await workflows.transitionOf(productId, workflowVersion, fromStatusId, statusId);
      if (edge.isSome() && !edge.unwrap().toArchived) reachable.push(edge.unwrap().toStatusId); // ADR-0027: an archived target is not available
    }
    return reachable;
  }
}
