import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketVisibilityScope } from './ports/ticket-list.reader.js';
import type { TransitionConditions } from './ports/workflow.directory.js';

/** In what capacity somebody looks at a ticket: the customer who asked, or an agent of the product. */
export type TicketViewer = 'CONTACT' | 'AGENT';

/**
 * Pure (ADR-0017, ADR-0025, golden rule 9): who may see a ticket and who may assign it. Roles and teams come from Tasuke (the
 * `ActorRef` the guards build), never from a token. It always asks about the ticket's own `ownerTeamId`, never "the help desk of
 * the product" looked up now (so it does not change when a product has several), and a role in one product grants nothing in another.
 *
 * - A CONTACT sees the tickets they opened, in the product of their token (the token of one product opens nothing of another).
 *   `companyScope` does not widen it yet: the actor does not carry its company, and looking it up is the next slice's.
 * - An AGENT sees a ticket of their product when they belong to its owner team or are `SUPERVISOR` or more, who see every team of it.
 *   A tenant admin without a membership sees nothing. A specialist works on escalations, not on the ticket.
 * - A ticket without a product or an owner team (triage, not built in this slice) is seen by nobody here: whoever may see it is
 *   the triage team's membership (ADR-0018), which is its own policy.
 */
/** A ticket of the triage queue, or one discarded from it: a ticket without a product (ADR-0018). Classifying gives it one for good. */
export const isTriageTicket = (ticket: Ticket): boolean => ticket.productId === null;

export class TicketAccessPolicy {
  viewerOf(actor: ActorRef, ticket: Ticket): Option<TicketViewer> {
    const { productId, ownerTeamId } = ticket;
    if (productId === null || ownerTeamId === null) return None;
    if (actor.type === 'CONTACT') return actor.contactId === ticket.contactId && actor.productId === productId ? Some('CONTACT') : None;
    if (actor.type !== 'AGENT') return None;
    const role = roleIn(actor, productId);
    if (role.isNone()) return None;
    return hasAtLeast(role.unwrap(), 'SUPERVISOR') || actor.teamIds.includes(ownerTeamId) ? Some('AGENT') : None;
  }

  /**
   * ADR-0055 §6 (precising ADR-0017): a member of a team an escalation of the ticket passed through (`escalatedTeamIds`: every leg, open or closed) reads the ticket and its
   * conversation, READ-ONLY, when they hold a role in its product. Only reads ask this: every write keeps `viewerOf`, so a specialist never replies to the
   * customer (golden rule 1), notes, assigns or moves the ticket. Whoever `viewerOf` already lets see the ticket is answered as before.
   */
  readerOf(actor: ActorRef, ticket: Ticket, escalatedTeamIds: readonly string[]): Option<TicketViewer | 'SPECIALIST'> {
    const viewer = this.viewerOf(actor, ticket);
    if (viewer.isSome() || actor.type !== 'AGENT' || ticket.productId === null) return viewer;
    const inEscalatedTeam = escalatedTeamIds.some((teamId) => actor.teamIds.includes(teamId));
    return inEscalatedTeam && roleIn(actor, ticket.productId).isSome() ? Some('SPECIALIST') : None;
  }

  /**
   * The same rule as `viewerOf` for an agent, as data a query can apply (ADR-0017, ADR-0025): a list shows only what is in the scope, and
   * nothing is read and then filtered. Only an agent has one: a list is for agents. A test checks it against `viewerOf` for every actor and ticket.
   */
  listScopeOf(actor: ActorRef): TicketVisibilityScope | undefined {
    if (actor.type !== 'AGENT') return undefined;
    return {
      supervisedProductIds: actor.memberships.filter((m) => hasAtLeast(m.role, 'SUPERVISOR')).map((m) => m.productId),
      memberProductIds: actor.memberships.map((m) => m.productId),
      teamIds: [...actor.teamIds],
    };
  }

  /**
   * Who works the triage queue of the organization (ADR-0018 as modified by ADR-0051): every agent who belongs to at least one team, of any product. The tickets in
   * triage have no product, so no role in one is asked: the team memberships come from Tasuke (golden rule 9) and an agent in none sees no ticket at all (ADR-0017).
   * The administrator of the organization works triage only as such an agent: its mark grants nothing here. The actor is built for an active agent only.
   */
  canWorkTriage(actor: ActorRef): boolean {
    return actor.type === 'AGENT' && actor.teamIds.length > 0;
  }

  /**
   * Golden rule 1 (ADR-0017, ADR-0025): replying to the customer, and resending a failed reply, is for the members of the ticket's OWNER help desk team,
   * whatever their role in the product. No role replaces the membership: a SUPERVISOR or a PRODUCT_ADMIN outside the team sees the ticket and does not
   * write to its customer. It asks about the team of THE ticket, never the product's help desk looked up now.
   */
  canReplyToCustomer(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type !== 'AGENT' || ticket.ownerTeamId === null) return false;
    const viewer = this.viewerOf(actor, ticket);
    return viewer.isSome() && viewer.unwrap() === 'AGENT' && actor.teamIds.includes(ticket.ownerTeamId);
  }

  /**
   * Discard and restore (ADR-0024, ADR-0025): the members of the ticket's OWNER team, with at least `AGENT` in the product. It asks
   * for the team of THE ticket, never the product's help desk looked up now. Seeing the ticket is not enough: a `SUPERVISOR` outside
   * the team sees it and does not discard it, as they do not take it for themselves. A ticket in triage has its own branch (the triage
   * team), which does not exist yet, so nobody discards it here.
   */
  canDiscard(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type !== 'AGENT') return false;
    const viewer = this.viewerOf(actor, ticket); // an agent that sees it has a role in its product, so at least AGENT
    return viewer.isSome() && viewer.unwrap() === 'AGENT' && actor.teamIds.includes(ticket.ownerTeamId as string);
  }

  /**
   * Rewrite the subject of a ticket (ADR-0039): the help desk's, so the rule of discarding: the members of the ticket's OWNER team with at least `AGENT` in the product. A
   * `SUPERVISOR` outside the team sees the ticket and does not rewrite it, as they do not take it. The customer never does: a help desk rewrite is internal (golden rule 2).
   */
  canChangeSubject(actor: ActorRef, ticket: Ticket): boolean {
    return this.canDiscard(actor, ticket);
  }

  /**
   * Set the priority of a ticket (A7): the help desk's, so again the rule of discarding: the members of the ticket's OWNER team with at least `AGENT` in the product. A `SUPERVISOR`
   * outside the team sees the ticket and does not set its priority, as they do not take it. The customer never does: the priority is the help desk's own triage (golden rule 2).
   */
  canChangePriority(actor: ActorRef, ticket: Ticket): boolean {
    return this.canDiscard(actor, ticket);
  }

  /**
   * Change the topic of a ticket (ADR-0042, docs/04 `ChangeTicketTopic`): the members of the ticket's OWNER team with at least `AGENT` in the product, as for its priority. A
   * `SUPERVISOR` outside the team sees the ticket and does not classify it. The customer never does: the topic is the help desk's classification.
   */
  canChangeTopic(actor: ActorRef, ticket: Ticket): boolean {
    return this.canDiscard(actor, ticket);
  }

  /**
   * Link the customer of a ticket to a company, or unlink them, from the ticket (ADR-0041): the `PRODUCT_ADMIN` of the ticket's product, who sees every ticket of it. It is the rule of
   * the contacts API for a contact (ADR-0032), asked here through the ticket: an owner-team AGENT or a SUPERVISOR sees the ticket and does not decide who the customer's company is.
   */
  canLinkCustomerCompany(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type !== 'AGENT' || ticket.productId === null || this.viewerOf(actor, ticket).isNone()) return false;
    return roleIn(actor, ticket.productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
  }

  /**
   * "Cambiar estado" (docs/04, ADR-0017): an agent that sees the ticket makes the transitions its conditions allow. They all must hold:
   * at least the role asked for in the product (a role includes the ones below it), only the assignee, members of some of the
   * teams named. No role replaces a membership the transition asks for, and none of them skips a condition: a `SUPERVISOR` outside
   * the owner team sees the ticket but moves it only through a transition that does not name teams. The customer who owns the ticket
   * never moves it.
   */
  canTransition(actor: ActorRef, ticket: Ticket, conditions: TransitionConditions): boolean {
    if (actor.type !== 'AGENT') return false;
    const viewer = this.viewerOf(actor, ticket);
    if (viewer.isNone() || viewer.unwrap() !== 'AGENT') return false;
    const { minimumRole } = conditions;
    if (minimumRole !== null && !roleIn(actor, ticket.productId as string).map((role) => hasAtLeast(role, minimumRole)).unwrapOr(false)) return false;
    if (conditions.assigneeOnly && ticket.assigneeId !== actor.agentId) return false;
    if (conditions.teamIds.length > 0 && !conditions.teamIds.some((teamId) => actor.teamIds.includes(teamId))) return false;
    return true;
  }

  /**
   * "Tomar / asignar" (docs/04): the members of the owner team take a ticket (it goes to them, and it was theirs or nobody's);
   * putting it on another agent, or taking it from one, is a reassignment and needs `SUPERVISOR`. Whether the assignee belongs
   * to the owner team is another aggregate's to say: the use case asks.
   */
  canAssign(actor: ActorRef, ticket: Ticket, assigneeId: string): boolean {
    if (actor.type !== 'AGENT') return false;
    const viewer = this.viewerOf(actor, ticket);
    if (viewer.isNone() || viewer.unwrap() !== 'AGENT') return false;
    const takesIt = assigneeId === actor.agentId && (ticket.assigneeId === null || ticket.assigneeId === actor.agentId);
    if (takesIt) return true;
    const role = roleIn(actor, ticket.productId as string); // an agent that sees the ticket has a role in its product
    return role.map((r) => hasAtLeast(r, 'SUPERVISOR')).unwrapOr(false);
  }
}
