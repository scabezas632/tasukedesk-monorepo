import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { Ticket } from '../domain/ticket.js';
import type { DiscardReason } from '../domain/ticket-vocabulary.js';
import type { TicketNotFoundError, TicketRelationNotAllowedError } from '../domain/ticketing.errors.js';
import { loadRelatableTicket } from './relate-tickets.js';
import type { TicketRelationDeps } from './relate-tickets.js';
import { shownTicket } from './frozen-ticket.js';

export interface ListRelatedTicketsQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
}

/** One related ticket as a row of the ticket list shows it (ids, number, subject, status, assignee, discard), and when the two were related. Never the customer. */
export interface RelatedTicketRow extends FrozenMark {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly assigneeId: string | null;
  readonly discard: { readonly reason: DiscardReason; readonly discardedAt: Date } | null;
  readonly relatedAt: Date;
}

export type ListRelatedTicketsError = TicketNotFoundError | TicketRelationNotAllowedError;

/** The row of a related ticket; `undefined` for one with no place in a product (a related ticket always had one: it was related out of triage). */
function rowOf(actor: ActorRef, ticket: Ticket, relatedAt: Date): RelatedTicketRow | undefined {
  const s = shownTicket(actor, ticket.toSnapshot());
  const state = s.state;
  const place = state.type === 'PRODUCT' ? state : state.type === 'DISCARDED' ? state.previous : null;
  if (place === null) return undefined;
  const discard = state.type === 'DISCARDED' ? { reason: state.reason, discardedAt: state.discardedAt } : null;
  return { id: s.id, number: s.number, subject: s.subject, statusId: place.statusId, statusCategory: place.statusCategory, assigneeId: s.assigneeId, discard, relatedAt, ...frozenMarkOf(actor, s) };
}

/**
 * The related tickets of a ticket (ADR-0076 §1, §8): every ticket related with it DIRECTLY, newest relation first (at most 200, so no pages), a CLOSED or
 * discarded one too (the panel shows it and does not offer it for a common reply). Only for its owner help desk: a specialist of an escalation team or a
 * SUPERVISOR outside the team reads the ticket and gets a 403 here; whoever does not see it, a 404.
 */
export class ListRelatedTickets {
  constructor(private readonly deps: TicketRelationDeps) {}

  async execute(query: ListRelatedTicketsQuery): Promise<Result<readonly RelatedTicketRow[], ListRelatedTicketsError>> {
    const loaded = await loadRelatableTicket(this.deps, query.actor, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const relations = await this.deps.relations.relatedOf(ticket.id);
    const found = new Map((await this.deps.tickets.findByIds(relations.map((relation) => relation.otherThan(ticket.id)))).map((each) => [each.id, each]));
    const rows = relations.map((relation) => {
      const other = found.get(relation.otherThan(ticket.id));
      return other === undefined ? undefined : rowOf(query.actor, other, relation.relatedAt); // a ticket that can no longer be loaded is left out
    });
    return Ok(rows.filter((row): row is RelatedTicketRow => row !== undefined));
  }
}
