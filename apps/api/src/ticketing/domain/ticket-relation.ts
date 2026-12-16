import type { ActorSummary } from '../../shared/kernel/actor-ref.js';
import { actorSummary } from '../../shared/kernel/actor-ref.js';
import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { TicketNotRelatableError } from './ticketing.errors.js';

export const TICKETS_RELATED = 'ticketing.tickets-related';
export const TICKETS_UNRELATED = 'ticketing.tickets-unrelated';

/** ADR-0076 §1: a ticket has at most this many related tickets. */
export const MAX_RELATED_TICKETS = 200;

export interface TicketRelationSnapshot {
  id: string;
  version: number;
  tenantId: TenantId;
  /** The product of both tickets (and so of their help desk, ADR-0025). */
  productId: string;
  /** The ordered pair (`a < b`): relating A with B is the same relation as B with A, and a unique index on the pair keeps one. */
  a: string;
  b: string;
  /** Who related them, by kind and id (never a name). */
  relatedBy: ActorSummary;
  relatedAt: Date;
}

export interface RelateTicketsInput {
  /** The ticket the relation was made from. */
  readonly ticketId: string;
  readonly relatedTicketId: string;
  readonly productId: string;
}

/**
 * Two tickets of one product related without an escalation (ADR-0076 §1): symmetric, direct only, and no change of either ticket. Its own aggregate (the
 * `ticket_relations` collection) so that relating never writes two tickets at once. Whether the tickets may be related (same product and help desk, their
 * state, the cap of 200) is the use case's: the tickets are other aggregates. The events carry ids only (golden rule 7).
 */
export class TicketRelation extends AggregateRoot<string> {
  private constructor(private readonly state: TicketRelationSnapshot) {
    super(state.id, state.version);
  }

  /** The ordered pair of two ticket ids: the key of the relation whichever ticket it is asked from. */
  static pairOf(ticketId: string, otherTicketId: string): readonly [string, string] {
    return ticketId < otherTicketId ? [ticketId, otherTicketId] : [otherTicketId, ticketId];
  }

  static relate(input: RelateTicketsInput, ctx: DomainContext): Result<TicketRelation, TicketNotRelatableError> {
    if (input.ticketId === input.relatedTicketId) return Err(new TicketNotRelatableError('SAME_TICKET'));
    const [a, b] = TicketRelation.pairOf(input.ticketId, input.relatedTicketId);
    const { type, id } = actorSummary(ctx.actor); // only the kind and id are kept (no ADR-0156 §11 mark), as the stored document does
    const relation = new TicketRelation({ id: ctx.nextId(), version: 0, tenantId: ctx.tenantId, productId: input.productId, a, b, relatedBy: { type, id }, relatedAt: ctx.now });
    relation.emit(TICKETS_RELATED, input.ticketId, ctx);
    return Ok(relation);
  }

  static fromSnapshot(snapshot: TicketRelationSnapshot): TicketRelation {
    return new TicketRelation({ ...snapshot, relatedBy: { ...snapshot.relatedBy }, relatedAt: new Date(snapshot.relatedAt) });
  }

  get pair(): readonly [string, string] {
    return [this.state.a, this.state.b];
  }

  get productId(): string {
    return this.state.productId;
  }

  get relatedAt(): Date {
    return new Date(this.state.relatedAt);
  }

  /** The ticket of the pair that is not `ticketId`. */
  otherThan(ticketId: string): string {
    return ticketId === this.state.a ? this.state.b : this.state.a;
  }

  /**
   * Records that the relation ends, taken from `ticketId` by the actor of the context: an agent of the help desk, or the system when the owner help desk of a
   * ticket changed (ADR-0076 §1). The repository removes it with this event.
   */
  unrelate(ticketId: string, ctx: DomainContext): void {
    this.emit(TICKETS_UNRELATED, ticketId, ctx);
  }

  toSnapshot(): TicketRelationSnapshot {
    return { ...this.state, relatedBy: { ...this.state.relatedBy }, relatedAt: new Date(this.state.relatedAt) };
  }

  private emit(type: string, fromTicketId: string, ctx: DomainContext): void {
    const payload = { ticketId: fromTicketId, relatedTicketId: this.otherThan(fromTicketId), productId: this.state.productId };
    this.record(eventOf(type, { type: 'TicketRelation', id: this.id, productId: this.state.productId }, payload, ctx));
  }
}
