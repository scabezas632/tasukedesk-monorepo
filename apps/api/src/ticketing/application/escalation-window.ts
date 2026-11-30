import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { Option } from '../../shared/kernel/result.js';
import type { StatusMove, Ticket } from '../domain/ticket.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TicketDependency } from '../domain/ticket-dependency.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface EscalationWindowDeps {
  readonly statuses: StatusDirectory;
  readonly workflows: WorkflowDirectory;
  readonly dependencies: TicketDependencyRepository;
  /** To read the dependent tickets of the open dependencies: one in WAITING_CUSTOMER waits for the help desk (ADR-0125 §3). */
  readonly tickets: TicketRepository;
  /** Whether an escalation of the ticket waits for the help desk (AWAITING_INFORMATION, ADR-0125 §3). */
  readonly escalations: OpenEscalationsReader;
  readonly unitOfWork: UnitOfWork;
  readonly logger: AppLogger;
  /** The customer's SLA clocks (ADR-0058), which follow the moves of the escalation window. */
  readonly sla: TicketSlaKeeper;
}

/** What changed in the escalation window of a ticket, as the caller knows it. */
export interface EscalationWindowChange {
  /** Whether any escalation of the ticket is open after the change. */
  readonly openEscalations: boolean;
  /**
   * An item of the window is open because of the change: `ESCALATION` when an escalation opened and no other escalation of the ticket was open (the escalations
   * know it exactly, once per opening); `DEPENDENCY` when a dependency of the ticket is open (its tracking reads it as it is now, on any event, so only the window
   * the ticket tracks tells whether it is the first one). `null` otherwise.
   */
  readonly opened: 'ESCALATION' | 'DEPENDENCY' | null;
  /** An item of the window closed with the change, and whether it ended resolved (an escalation RESOLVED, a dependent ticket SOLVED or CLOSED). */
  readonly closed: { readonly resolved: boolean } | null;
  /** The dependency that changed, as it is now: the store may not show a write of this unit of work yet. */
  readonly dependency?: TicketDependency;
}

/** The actor of the moves the window causes (ADR-0055 §5, ADR-0125 §2): the system, in the tenant of the change, never the agent who caused it. */
const SYNC_REASON = 'escalation-sync';

/**
 * ADR-0053 §4, ADR-0055 §5, ADR-0125 §2: the ONE computation of the escalation window of a ticket, which counts its open escalations and the open dependencies it
 * opened (ADR-0110 §3: the dependent ticket is not SOLVED, CLOSED nor DISCARDED) as items of a single window. Both `SyncTicketWithEscalations` and
 * `TrackTicketDependency` call it inside their unit of work, with the ticket loaded; the caller saves it, moved or not.
 *
 * - The first open item opens the window: the ticket moves to the status with the INTERNAL_REVIEW role. Opening another one moves nothing.
 * - The last item that closes closes it: to the PENDING_COMMUNICATION status when an item of the window ended resolved, else to the REOPEN one.
 * - While it is open, the turn (§3) is recomputed over the WHOLE window on every call: when any item waits for the help desk (an escalation in
 *   AWAITING_INFORMATION, a dependent ticket in WAITING_CUSTOMER) the ticket moves from the INTERNAL_REVIEW status to the INFORMATION_REQUESTED one, and back
 *   when none does. Only from the status of the other role: a ticket an agent or the conversation moved elsewhere stays where it is. A window whose first item
 *   already waits opens straight in INFORMATION_REQUESTED. The close moves from any status but SOLVED and CLOSED, INFORMATION_REQUESTED included.
 * - The ticket remembers the open window and whether an item of it ended resolved (`Ticket.escalationWindow`), because the window spans both contexts: an
 *   escalation resolved while a dependency kept the window open still counts when that dependency closes.
 *
 * The moves are transitions of the SYSTEM: no edge, condition or validator of the workflow, statuses found by role (golden rule 5), never into SOLVED nor from a
 * SOLVED, CLOSED or discarded ticket (golden rule 6, `Ticket.moveForEscalations`). When the version the ticket runs on has no such transition the ticket moves
 * anyway, and a warning with ids only is logged after the commit.
 *
 * No backfill (ADR-0125 §5): a window open at the deploy is not tracked by the ticket. An escalation that is open counts as tracked; a dependency that was already
 * open does not open the window again for another item, and still closes it.
 */
export class EscalationWindow {
  constructor(private readonly deps: EscalationWindowDeps) {}

  async follow(ticket: Ticket, change: EscalationWindowChange, ctx: DomainContext): Promise<void> {
    const productId = ticket.productId;
    if (productId === null) return; // a ticket in triage has no workflow to move in
    const open = await this.openDependenciesOf(ticket.id, change.dependency);
    const openDependencies = open.length > 0;
    const tracked = ticket.escalationWindow;
    if (change.openEscalations || openDependencies) {
      const waits = (change.openEscalations && (await this.deps.escalations.hasEscalationAwaitingInformation(ticket.id))) || (await this.anyDependentWaits(open));
      const review = await this.statusFor(this.deps.statuses.internalReviewStatusOf(productId), 'INTERNAL_REVIEW', productId);
      const asked = await this.statusFor(this.deps.statuses.informationRequestedStatusOf(productId), 'INFORMATION_REQUESTED', productId);
      if (this.opensWindow(change, tracked !== null, openDependencies)) {
        ticket.closeEscalationWindow(); // a new window remembers nothing of an earlier one
        await this.move(ticket, waits ? asked : review, ctx);
      } else {
        const at = this.statusIdOf(ticket);
        if (waits && at === review.statusId) await this.move(ticket, asked, ctx);
        if (!waits && at === asked.statusId) await this.move(ticket, review, ctx);
      }
      ticket.keepEscalationWindowOpen(change.closed?.resolved ?? false);
    } else if (tracked !== null || change.closed !== null) {
      const resolved = (tracked?.anyResolved ?? false) || (change.closed?.resolved ?? false);
      const target = resolved
        ? await this.statusFor(this.deps.statuses.pendingCommunicationStatusOf(productId), 'PENDING_COMMUNICATION', productId)
        : await this.statusFor(this.deps.statuses.reopenStatusOf(productId), 'REOPEN', productId);
      await this.move(ticket, target, ctx);
      ticket.closeEscalationWindow();
      ticket.endCustomerReplyPause(); // ADR-0058 §3: the ticket left the escalated state
    }
    await this.deps.sla.keep(ticket, ctx);
  }

  /**
   * Whether the change opens the window. An escalation that opens with no other escalation open opens it unless a dependency the ticket tracks holds it open
   * already; a dependency opens it only when the ticket tracks no window and no escalation is open (any event of an open dependency asks, so this is what makes
   * a repeated event move nothing).
   */
  private opensWindow(change: EscalationWindowChange, tracked: boolean, openDependencies: boolean): boolean {
    if (change.opened === 'ESCALATION') return !openDependencies || !tracked;
    return change.opened === 'DEPENDENCY' && !tracked && !change.openEscalations;
  }

  /** The open dependencies of the ticket, the one that changed as it is now. */
  private async openDependenciesOf(ticketId: string, changed: TicketDependency | undefined): Promise<TicketDependency[]> {
    const all = await this.deps.dependencies.listByOriginTicket(ticketId);
    const current = all.map((dependency) => (changed !== undefined && dependency.id === changed.id ? changed : dependency));
    if (changed !== undefined && changed.originTicketId === ticketId && !current.includes(changed)) current.push(changed);
    return current.filter((dependency) => dependency.isOpen);
  }

  /** ADR-0125 §3: a dependent ticket in WAITING_CUSTOMER waits for the help desk (the other product answered the requester and waits for the reply). */
  private async anyDependentWaits(open: readonly TicketDependency[]): Promise<boolean> {
    if (open.length === 0) return false;
    const dependents = await this.deps.tickets.findByIds(open.map((dependency) => dependency.dependentTicketId));
    return dependents.some((dependent) => {
      const state = dependent.ticketState;
      return state.type === TicketStateType.PRODUCT && state.statusCategory === StatusCategory.WAITING_CUSTOMER;
    });
  }

  private statusIdOf(ticket: Ticket): string | undefined {
    const state = ticket.ticketState;
    return state.type === TicketStateType.PRODUCT ? state.statusId : undefined;
  }

  /** A catalog always has a status for each sync role (ADR-0027, ADR-0035): one missing is a bug of ours, never an outcome. */
  private async statusFor(found: Promise<Option<StatusMove>>, role: string, productId: string): Promise<StatusMove> {
    const status = await found;
    if (status.isNone()) throw new Error(`The product ${productId} has no status with the ${role} role`);
    return status.unwrap();
  }

  private async move(ticket: Ticket, into: StatusMove, ctx: DomainContext): Promise<void> {
    const state = ticket.ticketState;
    // The products context answers a status of the catalog that is not SOLVED nor CLOSED: a refusal is a bug of ours, never an outcome.
    if (!ticket.moveForEscalations(into, systemOf(ctx)).unwrap() || state.type !== TicketStateType.PRODUCT) return;
    const productId = ticket.productId as string; // a product ticket has one
    const edge = await this.deps.workflows.transitionOf(productId, state.workflowVersion, state.statusId, into.statusId);
    if (edge.isNone()) {
      this.deps.unitOfWork.afterCommit(() => this.deps.logger.warn('ticket_moved_outside_its_workflow', { ticketId: ticket.id, productId, workflowVersion: state.workflowVersion }));
    }
  }
}

/** The same instant and correlation, another actor: the moves the window causes are the system's (ADR-0055 §5). */
export const systemOf = (ctx: DomainContext): DomainContext => ({ ...ctx, actor: { type: 'SYSTEM', tenantId: ctx.tenantId, reason: SYNC_REASON } });
