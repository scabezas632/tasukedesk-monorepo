import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Ticket } from '../domain/ticket.js';
import { resolvesDependency } from '../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import { InvalidTicketDataError, InvalidTransitionError, TicketHasOpenDependenciesError, TicketNotFoundError, TransitionNotAllowedError, TransitionValidationFailedError } from '../domain/ticketing.errors.js';
import type { OpenDependencyRef, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { TransitionValidatorName, WorkflowDirectory } from './ports/workflow.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

/**
 * Step 1 of a transition (below), shared with the bulk status by category (ADR-0084 §3) so the two cannot drift: the ticket, refused as not found to whoever
 * does not work it (ADR-0063 §7: its current assignee too) and as not allowed to the customer who owns it. Whether the ticket can move at all is asked of the
 * ticket itself (`placeInWorkflow`) by each caller, after its own check of the target.
 */
export async function loadTicketToMove(tickets: TicketRepository, access: TicketAccessPolicy, actor: ActorRef, ticketId: string): Promise<Result<Ticket, TicketNotFoundError | TransitionNotAllowedError>> {
  const loaded = await loadTicket(tickets, ticketId);
  if (loaded.isErr()) return loaded;
  const ticket = loaded.unwrap();
  // ADR-0085 §5: an automation moves the tickets of its rule's product only; the edge's conditions are `canTransition`'s, as for anyone.
  if (actor.type === 'AUTOMATION') return access.automates(actor, ticket) ? Ok(ticket) : Err(new TicketNotFoundError());
  const viewer = access.workerOf(actor, ticket);
  if (viewer.isNone()) return Err(new TicketNotFoundError());
  if (viewer.unwrap() !== 'AGENT') return Err(new TransitionNotAllowedError());
  return Ok(ticket);
}

export interface TransitionTicketCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The status the ticket is asked to move to. */
  readonly toStatusId: string;
  /**
   * ADR-0110 §3: resolve the ticket even though it has open dependencies on other products. Only an agent who saw the warning sets it (the panel); the bulk
   * action, the automations and Slack never do, so their resolving moves are refused while a dependency is open.
   */
  readonly confirmOpenDependencies?: boolean;
  readonly correlationId?: string;
}

export interface TransitionTicketResult {
  readonly statusId: string;
  /** The category of that status (golden rule 5). */
  readonly statusCategory: StatusCategory;
}

export type TransitionTicketError =
  | TicketNotFoundError
  | TransitionNotAllowedError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | InvalidTransitionError
  | TransitionValidationFailedError
  | TicketHasOpenDependenciesError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * "Cambiar estado" (docs/04, ADR-0017, ADR-0020, ADR-0027). The workflow of the ticket decides, and it is the VERSION the ticket runs
 * on, from the status it is in: publishing a new version does not touch it. In this order, so that nobody learns what they may not:
 *
 * 1. Whoever does not see the ticket is told it does not exist; the customer who owns it knows it does, and the status is the help
 *    desk's to change, so they are refused.
 * 2. A ticket that is CLOSED (immutable), DISCARDED or in triage cannot move at all.
 * 3. The version has an edge to that status (and the status was not archived since: ADR-0027 leaves the published versions as they
 *    are, so ticketing treats a transition into an archived status as not available).
 * 4. The conditions of the edge hold for the actor (a role, only the assignee, members of some teams).
 * 5. The validators pass: today `NO_OPEN_ESCALATIONS` (golden rule 6), asked of the escalations context through a port. Conditions
 *    come first: whoever may not make the transition learns nothing of the escalations.
 * 6. A move that resolves the ticket (a SOLVED or CLOSED category) while tickets of other products it depends on are open is refused, unless the command
 *    confirms it (ADR-0110 §3, the weak block). It is not a validator of the workflow (ADR-0027) and not golden rule 6, which came first and has no
 *    exception. A dependency is open while its dependent ticket, read now in this unit of work, is not SOLVED, CLOSED or DISCARDED. Discarding is not a move.
 *    Closing a ticket that is already SOLVED asks nothing (the product owner, 2026-11-13): it was confirmed, or had none open, when it was solved.
 *
 * Nothing is written unless all of it holds; the ticket and its event are one transaction.
 */
export class TransitionTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly workflows: WorkflowDirectory,
    private readonly escalations: OpenEscalationsReader,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
    private readonly sla: TicketSlaKeeper,
    /** The tickets of other products this one waits on (ADR-0110 §3). */
    private readonly dependencies: TicketDependencyRepository,
  ) {}

  async execute(command: TransitionTicketCommand): Promise<Result<TransitionTicketResult, TransitionTicketError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<TransitionTicketResult, TransitionTicketError>> => {
      const loaded = command.actor.type === 'INTEGRATION' ? await this.loadForIntegration(command.actor, command.ticketId) : await loadTicketToMove(this.tickets, this.access, command.actor, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const toStatusId = canonicalUuid(command.toStatusId);
      if (toStatusId === undefined) return Err(new InvalidTicketDataError('statusId'));
      const place = ticket.placeInWorkflow();
      if (place.isErr()) return place;

      const { statusId, workflowVersion } = place.unwrap();
      const found = await this.workflows.transitionOf(ticket.productId as string, workflowVersion, statusId, toStatusId);
      if (found.isNone()) return Err(new InvalidTransitionError('NOT_IN_WORKFLOW'));
      const rule = found.unwrap();
      if (rule.toArchived) return Err(new InvalidTransitionError('STATUS_ARCHIVED'));
      if (!this.access.canTransition(command.actor, ticket, rule.conditions)) return Err(new TransitionNotAllowedError());
      const refused = await this.refusedBy(rule.validators, ticket);
      if (refused !== undefined) return Err(new TransitionValidationFailedError(refused));
      const openDependencies = resolvesAnew(ticket, rule.toCategory) ? await this.openDependenciesOf(ticket) : [];
      if (openDependencies.length > 0 && command.confirmOpenDependencies !== true) return Err(new TicketHasOpenDependenciesError(openDependencies));

      const openDependencyTicketIds = openDependencies.map((dependency) => dependency.ticketId);
      const moved = ticket.transitionTo({ statusId: rule.toStatusId, statusCategory: rule.toCategory, openDependencyTicketIds }, ctx);
      if (moved.isErr()) return moved;
      await this.sla.keep(ticket, ctx);
      const saved = await this.tickets.save(ticket);
      if (saved.isErr()) return saved;
      return Ok({ statusId: rule.toStatusId, statusCategory: rule.toCategory });
    });
  }

  /**
   * ADR-0125 §2: an integration moves the tickets of its product, through this use case only. It is admitted here and not in `loadTicketToMove`, so the
   * status by category (the bulk action, the automations) keeps refusing it; the edge's conditions and validators are `canTransition`'s and the workflow's.
   */
  private async loadForIntegration(actor: ActorRef, ticketId: string): Promise<Result<Ticket, TicketNotFoundError>> {
    const loaded = await loadTicket(this.tickets, ticketId);
    if (loaded.isErr()) return loaded;
    return this.access.integrates(actor, loaded.unwrap()) ? loaded : Err(new TicketNotFoundError());
  }

  /**
   * The dependencies of the ticket whose dependent ticket is open now, in the order they were opened. The dependent tickets' own state decides, never the
   * dependency's `resolvedAt` (an eventually consistent copy). A dependent ticket that cannot be read blocks nothing.
   */
  private async openDependenciesOf(ticket: Ticket): Promise<readonly OpenDependencyRef[]> {
    const dependencies = await this.dependencies.listByOriginTicket(ticket.id);
    if (dependencies.length === 0) return [];
    const dependents = new Map((await this.tickets.findByIds(dependencies.map((dependency) => dependency.dependentTicketId))).map((dependent) => [dependent.id, dependent]));
    return dependencies.flatMap((dependency) => {
      const dependent = dependents.get(dependency.dependentTicketId);
      if (dependent === undefined || !isUnresolved(dependent)) return [];
      return [{ ticketId: dependent.id, number: dependent.number, productId: dependency.toSnapshot().dependentProductId }];
    });
  }

  /** The first validator that refuses the move, or `undefined` when they all pass. A validator that is not known is a fault, never one that passes. */
  private async refusedBy(validators: readonly TransitionValidatorName[], ticket: Ticket): Promise<TransitionValidatorName | undefined> {
    for (const validator of validators) {
      switch (validator) {
        case 'NO_OPEN_ESCALATIONS':
          if (await this.escalations.hasOpenEscalations(ticket.id)) return validator;
          break;
        default:
          throw new Error(`The workflow carries a validator this context cannot evaluate: ${String(validator)}`);
      }
    }
    return undefined;
  }
}

/** The categories that resolve a ticket (ADR-0110 §3): a workflow may lead straight to CLOSED. */
const RESOLVING: ReadonlySet<StatusCategory> = new Set([StatusCategory.SOLVED, StatusCategory.CLOSED]);

/**
 * Whether the move enters the resolving categories (ADR-0110 §3): SOLVED, or CLOSED from a category that is not SOLVED. A SOLVED ticket closes without
 * confirming its open dependencies again, so a rule that closes solved tickets keeps working (decision of the product owner, 2026-11-13).
 */
const resolvesAnew = (ticket: Ticket, toCategory: StatusCategory): boolean => {
  if (!RESOLVING.has(toCategory)) return false;
  const state = ticket.ticketState;
  return !(toCategory === StatusCategory.CLOSED && state.type === TicketStateType.PRODUCT && state.statusCategory === StatusCategory.SOLVED);
};

/** A dependent ticket is open while it is not SOLVED, CLOSED or DISCARDED (ADR-0110 §3); one in triage is open too. */
const isUnresolved = (ticket: Ticket): boolean => !resolvesDependency(ticket.ticketState);
