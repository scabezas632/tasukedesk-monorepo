import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { TicketStateType } from './ticket-vocabulary.js';
import type { TicketState } from './ticket-vocabulary.js';
import { InternalRequestTargetNotAvailableError } from './ticketing.errors.js';

export const INTERNAL_REQUEST_OPENED = 'ticketing.internal-request-opened';
export const TICKET_DEPENDENCY_RESOLVED = 'ticketing.ticket-dependency-resolved';
export const TICKET_DEPENDENCY_REOPENED = 'ticketing.ticket-dependency-reopened';

const AGGREGATE_TYPE = 'TicketDependency';

/**
 * ADR-0110 §3: whether a dependent ticket in this state resolves its dependency: a SOLVED or CLOSED category status, or DISCARDED. Anything else is open, a ticket
 * in triage too. The one rule both the weak block (`TransitionTicket`) and the lifecycle (`TrackTicketDependency`) read.
 */
export function resolvesDependency(state: TicketState): boolean {
  if (state.type === TicketStateType.DISCARDED) return true;
  return state.type === TicketStateType.PRODUCT && (state.statusCategory === StatusCategory.SOLVED || state.statusCategory === StatusCategory.CLOSED);
}

export interface TicketDependencySnapshot {
  id: string;
  version: number;
  tenantId: TenantId;
  /** The ticket the internal request was opened from, and its product. */
  originTicketId: string;
  originProductId: string;
  /** The ticket the request opened in another product (`TicketSource.INTERNAL`), and that product. One dependency per dependent ticket. */
  dependentTicketId: string;
  dependentProductId: string;
  /** The agent who opened the request, by id (never a name nor an address). */
  openedBy: string;
  openedAt: Date;
  /** When the dependent ticket reached a SOLVED, CLOSED or DISCARDED state; `null` while it is open, and again once it is reopened. */
  resolvedAt: Date | null;
}

export interface OpenTicketDependencyInput {
  readonly originTicketId: string;
  readonly originProductId: string;
  readonly dependentTicketId: string;
  readonly dependentProductId: string;
  readonly openedBy: string;
}

/**
 * ADR-0110 §3: an origin ticket waits on a ticket of another product that an internal request opened. Its own aggregate (the `ticket_dependencies` collection),
 * not `Ticket.origin` (that is FOLLOW_UP and SPLIT, inside one product): opening it never writes the origin ticket. Whether the request may be opened (who reads
 * the origin ticket, whether the target receives requests) is the use case's. It is OPEN while the dependent ticket is not resolved; the dependent ticket's
 * lifecycle tells it so (`markResolved`, `markReopened`). The events carry ids only (golden rule 7), under the product of the origin ticket.
 */
export class TicketDependency extends AggregateRoot<string> {
  private constructor(private state: TicketDependencySnapshot) {
    super(state.id, state.version);
  }

  /** A ticket never depends on itself, nor on a ticket of its own product: an internal request goes to ANOTHER product (ADR-0110 §2). */
  static open(input: OpenTicketDependencyInput, ctx: DomainContext): Result<TicketDependency, InternalRequestTargetNotAvailableError> {
    if (input.originTicketId === input.dependentTicketId || input.originProductId === input.dependentProductId) return Err(new InternalRequestTargetNotAvailableError());
    const dependency = new TicketDependency({ id: ctx.nextId(), version: 0, tenantId: ctx.tenantId, ...pick(input), openedBy: input.openedBy, openedAt: ctx.now, resolvedAt: null });
    dependency.emit(INTERNAL_REQUEST_OPENED, ctx);
    return Ok(dependency);
  }

  static fromSnapshot(snapshot: TicketDependencySnapshot): TicketDependency {
    return new TicketDependency(copyOf(snapshot));
  }

  get originTicketId(): string {
    return this.state.originTicketId;
  }

  get dependentTicketId(): string {
    return this.state.dependentTicketId;
  }

  /** The agent who opened the request, by id. */
  get openedBy(): string {
    return this.state.openedBy;
  }

  /**
   * ADR-0110 §5: who talks to the other product for the origin ticket NOW: its current assignee, else the agent who opened the request. Never stored, so a
   * reassignment of the origin ticket hands the conversation over without anything else.
   */
  interlocutorFor(originAssigneeId: string | null): string {
    return originAssigneeId ?? this.state.openedBy;
  }

  get isOpen(): boolean {
    return this.state.resolvedAt === null;
  }

  /** The dependent ticket was resolved at `at`. False (nothing changes, nothing is recorded) when it was resolved already: the first time is kept. */
  markResolved(at: Date, ctx: DomainContext): boolean {
    if (!this.isOpen) return false;
    this.state = { ...this.state, resolvedAt: new Date(at) };
    this.emit(TICKET_DEPENDENCY_RESOLVED, ctx);
    return true;
  }

  /** The dependent ticket was reopened: the dependency is open again. False (nothing changes, nothing is recorded) when it was open. */
  markReopened(ctx: DomainContext): boolean {
    if (this.isOpen) return false;
    this.state = { ...this.state, resolvedAt: null };
    this.emit(TICKET_DEPENDENCY_REOPENED, ctx);
    return true;
  }

  toSnapshot(): TicketDependencySnapshot {
    return copyOf(this.state);
  }

  private emit(type: string, ctx: DomainContext): void {
    this.record(eventOf(type, { type: AGGREGATE_TYPE, id: this.id, productId: this.state.originProductId }, pick(this.state), ctx));
  }
}

/** The four ids an event carries, and nothing else of the dependency. */
function pick(source: OpenTicketDependencyInput | TicketDependencySnapshot): Pick<TicketDependencySnapshot, 'originTicketId' | 'originProductId' | 'dependentTicketId' | 'dependentProductId'> {
  return { originTicketId: source.originTicketId, originProductId: source.originProductId, dependentTicketId: source.dependentTicketId, dependentProductId: source.dependentProductId };
}

function copyOf(snapshot: TicketDependencySnapshot): TicketDependencySnapshot {
  return { ...snapshot, openedAt: new Date(snapshot.openedAt), resolvedAt: snapshot.resolvedAt === null ? null : new Date(snapshot.resolvedAt) };
}
