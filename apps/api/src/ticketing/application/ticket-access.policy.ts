import { hasAtLeast, isGroupContact, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { asksNothingOfWhoMoves } from '../../shared/kernel/transition-conditions.js';
import type { Ticket } from '../domain/ticket.js';
import { TicketSource } from '../domain/ticket-vocabulary.js';
import type { TicketVisibilityScope } from './ports/ticket-list.reader.js';
import type { TransitionConditions } from './ports/workflow.directory.js';

/** In what capacity somebody works a ticket: the customer who asked, or an agent of the product who works it (its owner team, a `SUPERVISOR` or more). */
export type TicketViewer = 'CONTACT' | 'AGENT';

/**
 * In what capacity somebody READS a ticket (ADR-0063 §1): as one who works it (`TicketViewer`), as a specialist through an escalation of their team (ADR-0055 §6),
 * or as an agent of the product who only reads it. The last two work none of it but its topic, priority and assignee (ADR-0063 §5).
 */
export type TicketReader = TicketViewer | 'SPECIALIST' | 'PRODUCT_AGENT';

/**
 * Pure (ADR-0017, ADR-0025, golden rule 9): who may see a ticket and who may assign it. Roles and teams come from Tasuke (the
 * `ActorRef` the guards build), never from a token. It always asks about the ticket's own `ownerTeamId`, never "the help desk of
 * the product" looked up now (so it does not change when a product has several), and a role in one product grants nothing in another.
 *
 * - A CONTACT sees the tickets they opened, in the product of their token (the token of one product opens nothing of another), never an internal request
 *   (`INTERNAL`, ADR-0110 §2). A customer of a group's widget (ADR-0116 §9) sees theirs of every product that is a member of the group now
 *   (`memberProductIds`, resolved by the use case) and the ones that entered through the group (the ticket's `groupId`).
 *   `companyScope` does not widen it yet: the actor does not carry its company, and looking it up is the next slice's.
 * - An AGENT WORKS a ticket of their product (`viewerOf`) when they belong to its owner team or are `SUPERVISOR` or more, who work every team of it.
 *   A tenant admin without a membership sees nothing. A specialist works on escalations, not on the ticket.
 * - ADR-0063: every AGENT with a role in the ticket's product READS it (`readerOf`, `listScopeOf`) and changes its topic, priority and assignee. Every other
 *   write keeps asking `viewerOf`, so reading the ticket never widens notes, attachments, splits, transitions, the subject, discards or replies.
 * - ADR-0121: a VIEWER reads every ticket of its product (`readerOf`, `listScopeOf`) and writes none of it: every write asks at least `AGENT` (`isProductWorker`, and
 *   `viewerOf` itself), even for a VIEWER that some data put in the owner team or on the ticket.
 * - ADR-0085 §5: an AUTOMATION works only the tickets of its rule's product (`automates`), and only through the branches that name it: reading, the assignee,
 *   the priority, the topic and transitions without conditions on who moves. It is never a viewer, a worker or a reader, so no agent-only write opens to it.
 * - ADR-0126 §2: an INTEGRATION (Linear's connection with a product) is no agent and no rule. It `integrates` only the tickets of its product, and only
 *   `canTransition` (an edge that asks nothing of who moves) names it; `AddInternalNote` asks `integrates` for its fixed note. Every other branch refuses it.
 * - A ticket without a product or an owner team (triage, not built in this slice) is seen by nobody here: whoever may see it is
 *   the triage team's membership (ADR-0018), which is its own policy.
 */
/** A ticket of the triage queue, or one discarded from it: a ticket without a product (ADR-0018). Classifying gives it one for good. */
export const isTriageTicket = (ticket: Ticket): boolean => ticket.productId === null;

export class TicketAccessPolicy {
  viewerOf(actor: ActorRef, ticket: Ticket): Option<TicketViewer> {
    const { productId, ownerTeamId } = ticket;
    if (productId === null || ownerTeamId === null) return None; // only triage: it never carries a group entry (ADR-0116 §8), so this hides no group ticket
    if (actor.type === 'CONTACT') {
      // ADR-0110 §2: an internal request is in no view of a customer, not even of the contact it was opened with; it is "not found" for them.
      if (ticket.source === TicketSource.INTERNAL) return None;
      if (actor.contactId !== ticket.contactId) return None;
      if (!isGroupContact(actor)) return actor.productId === productId ? Some('CONTACT') : None;
      // ADR-0116 §9: a group's customer sees their tickets of every product that is a member of the group now, and the ones that entered through the group even
      // after their product left it (a change of members hides nothing the customer opened through the group).
      return ticket.entry?.groupId === actor.groupId || (actor.memberProductIds ?? []).includes(productId) ? Some('CONTACT') : None;
    }
    if (actor.type !== 'AGENT') return None;
    const role = roleIn(actor, productId);
    if (role.isNone() || !hasAtLeast(role.unwrap(), 'AGENT')) return None; // ADR-0121: a VIEWER works nothing, whatever its teams
    return hasAtLeast(role.unwrap(), 'SUPERVISOR') || actor.teamIds.includes(ownerTeamId) ? Some('AGENT') : None;
  }

  /**
   * Who WORKS the ticket (ADR-0063 §7): whoever `viewerOf` lets work it, or its CURRENT assignee with a role in its product, whatever their team, as `AGENT`. It is
   * derived from the ticket's `assigneeId` on every request and never stored, so reassigning or unassigning takes it away at once. Only internal notes, attachments,
   * transitions (under every workflow condition) and splits ask this; replying to the customer (golden rule 1), the subject, discards, the company link and
   * escalations keep `viewerOf` and their own rules.
   */
  workerOf(actor: ActorRef, ticket: Ticket): Option<TicketViewer> {
    const viewer = this.viewerOf(actor, ticket);
    if (viewer.isSome() || actor.type !== 'AGENT' || ticket.assigneeId === null || ticket.assigneeId !== actor.agentId) return viewer;
    return this.isProductWorker(actor, ticket) ? Some('AGENT') : None; // ADR-0121: a VIEWER is never assignable, and works nothing if it were
  }

  /**
   * Who READS the ticket (ADR-0063 §1, keeping ADR-0055 §6): whoever `viewerOf` lets work it, as before; else a member of a team an escalation of the ticket passed
   * through (`escalatedTeamIds`: every leg, open or closed) with a role in its product, as `SPECIALIST`; else any other agent with a role in its product, as
   * `PRODUCT_AGENT`. Only reads and the three triage writes (topic, priority, assignee) ask this: every other write keeps `viewerOf`, so neither a specialist nor a
   * product agent replies to the customer (golden rule 1), notes or moves the ticket.
   */
  readerOf(actor: ActorRef, ticket: Ticket, escalatedTeamIds: readonly string[]): Option<TicketReader> {
    const viewer = this.viewerOf(actor, ticket);
    if (viewer.isSome() || !this.isProductReader(actor, ticket) || actor.type !== 'AGENT') return viewer;
    return escalatedTeamIds.some((teamId) => actor.teamIds.includes(teamId)) ? Some('SPECIALIST') : Some('PRODUCT_AGENT');
  }

  /**
   * ADR-0121 §5: whether the actor reads the ticket and writes nothing of it, because its role in the ticket's product is below `AGENT` (a VIEWER). Never true of
   * a role that works, nor of somebody who does not read the ticket. The panel shows such a ticket read-only, as the API marks it (`readOnlyAccess`).
   */
  readsOnly(actor: ActorRef, ticket: Ticket): boolean {
    return this.isProductReader(actor, ticket) && !this.isProductWorker(actor, ticket);
  }

  /** Whether the actor reads the ticket at all (`readerOf` without escalations: a specialist has a role in the product, so they read it anyway). */
  canRead(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type === 'AUTOMATION') return this.automates(actor, ticket);
    return this.readerOf(actor, ticket, []).isSome();
  }

  /**
   * The reading rule (`readerOf`) for an agent, as data a query can apply (ADR-0017, ADR-0063): a list shows only what is in the scope, and nothing is read and then
   * filtered. Every product where the agent has a role is seen whole. Only an agent has one: a list is for agents. A test checks it against `readerOf` for every actor and ticket.
   */
  listScopeOf(actor: ActorRef): TicketVisibilityScope | undefined {
    if (actor.type !== 'AGENT') return undefined;
    const productIds = actor.memberships.map((m) => m.productId);
    return { wholeProductIds: productIds, memberProductIds: [...productIds], teamIds: [...actor.teamIds] };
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
   * ADR-0127 §3, the rule of ADR-0057 §3 for a contact's address: whoever reads the ticket sees how many people a reply goes in copy to, and only the members of
   * the ticket's OWNER help desk team, with at least `AGENT` in its product, see who they are. They are who replies, so who sends the copy (golden rule 1): the
   * rule of replying to the customer. A SUPERVISOR or a PRODUCT_ADMIN outside the team, a specialist and a VIEWER read the count only.
   */
  canReadParticipants(actor: ActorRef, ticket: Ticket): boolean {
    return this.canReplyToCustomer(actor, ticket);
  }

  /**
   * Relate the ticket with another one, unrelate it and read its related tickets (ADR-0076 §1, the rule of ADR-0066 §1): the members of the ticket's OWNER help
   * desk team, as for replying to the customer, since the related tickets are who a common reply goes to. A SUPERVISOR outside the team, a specialist of an
   * escalation team or another agent of the product sees the ticket and is refused; the use case asks it of BOTH tickets.
   */
  canRelate(actor: ActorRef, ticket: Ticket): boolean {
    return this.canReplyToCustomer(actor, ticket);
  }

  /**
   * Link the ticket to a bulletin of Shirase, or take the link away (ADR-0173 §5): the rule of relating it, for the same reason. Publishing bulletins gives no part
   * in it (§9): that role sees how many tickets are linked, never which.
   */
  canLinkToBulletin(actor: ActorRef, ticket: Ticket): boolean {
    return this.canRelate(actor, ticket);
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

  /** ADR-0086 §4: mark a ticket without a satisfaction survey — same owner-team rule as discarding it. */
  canSuppressSatisfactionSurvey(actor: ActorRef, ticket: Ticket): boolean {
    return this.canDiscard(actor, ticket);
  }

  /**
   * Set the priority of a ticket (A7 as amended by ADR-0063 §2): every agent with at least `AGENT` in the ticket's product (never a VIEWER, ADR-0121), whatever their team; it is triage, and the agents of
   * a product share it. The customer never does: the priority is the help desk's own triage (golden rule 2).
   */
  canChangePriority(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type === 'AUTOMATION') return this.automates(actor, ticket);
    return this.isProductWorker(actor, ticket);
  }

  /**
   * Change the topic of a ticket (ADR-0042 as amended by ADR-0063 §2): every agent with at least `AGENT` in the ticket's product, as for its priority. The customer never does:
   * the topic is the help desk's classification.
   */
  canChangeTopic(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type === 'AUTOMATION') return this.automates(actor, ticket);
    return this.isProductWorker(actor, ticket);
  }

  /**
   * Change the custom field values of a ticket (ADR-0118 §10 over ADR-0063 §2): every agent with at least `AGENT` in the ticket's product, as for its topic. Not an automation
   * (ADR-0085 is phase 3 for fields), and the customer only through their own use case, which asks `viewerOf`.
   */
  canChangeCustomFields(actor: ActorRef, ticket: Ticket): boolean {
    return this.isProductWorker(actor, ticket);
  }

  /**
   * Change the tags of a ticket (ADR-0091 §2): the same readers who change its topic and priority, every agent with at least `AGENT` in the ticket's product (ADR-0063 §2, ADR-0121), and an automation
   * of its rule's product (§5). A tag is a mark of context, not work. The customer never does: tags are internal.
   */
  canChangeTags(actor: ActorRef, ticket: Ticket): boolean {
    return this.canChangeTopic(actor, ticket);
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
   * "Cambiar estado" (docs/04, ADR-0017, ADR-0063 §7): an agent that works the ticket (`workerOf`) makes the transitions its conditions allow. They all must hold:
   * at least the role asked for in the product (a role includes the ones below it), only the assignee, members of some of the
   * teams named. No role replaces a membership the transition asks for, and none of them skips a condition: a `SUPERVISOR` outside
   * the owner team sees the ticket but moves it only through a transition that does not name teams. The customer who owns the ticket
   * never moves it.
   */
  canTransition(actor: ActorRef, ticket: Ticket, conditions: TransitionConditions): boolean {
    if (actor.type === 'AUTOMATION') return this.automates(actor, ticket) && asksNothingOfWhoMoves(conditions);
    if (actor.type === 'INTEGRATION') return this.integrates(actor, ticket) && asksNothingOfWhoMoves(conditions); // ADR-0126 §2: no role, assignee or team
    if (actor.type !== 'AGENT') return false;
    const viewer = this.workerOf(actor, ticket); // ADR-0063 §7: the current assignee of another team moves it too, under the same conditions
    if (viewer.isNone() || viewer.unwrap() !== 'AGENT') return false;
    const { minimumRole } = conditions;
    if (minimumRole !== null && !roleIn(actor, ticket.productId as string).map((role) => hasAtLeast(role, minimumRole)).unwrapOr(false)) return false;
    if (conditions.assigneeOnly && ticket.assigneeId !== actor.agentId) return false;
    if (conditions.teamIds.length > 0 && !conditions.teamIds.some((teamId) => actor.teamIds.includes(teamId))) return false;
    return true;
  }

  /**
   * "Tomar / asignar" (docs/04, ADR-0063 §3): every agent with at least `AGENT` in the ticket's product (never a VIEWER, ADR-0121) takes it, puts it on another agent or takes it off whoever has it;
   * no `SUPERVISOR` is needed. Whether the assignee is an active agent of the product is another context's to say: the use case asks.
   */
  canAssign(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type === 'AUTOMATION') return this.automates(actor, ticket);
    return this.isProductWorker(actor, ticket);
  }

  /**
   * Open an internal request to another product from the ticket (ADR-0110 §2), and write in it as its interlocutor (§5): every reader of the ticket with at least
   * `AGENT` in its product, never a VIEWER (ADR-0121 §3). The interlocutor rule of §5 is the use case's, on top of this.
   */
  canRequestFromAnotherProduct(actor: ActorRef, ticket: Ticket): boolean {
    return this.isProductWorker(actor, ticket);
  }

  /**
   * ADR-0085 §5: whether an automation acts on the ticket: one of its rule's product, never more (golden rule 9), and never one in triage (it has no product).
   * Every other actor answers no. A transition still asks `canTransition`: an automation holds no role, is no assignee and is in no team, so it takes only the
   * edges that ask for none of them (ADR-0084 §3: the use case evaluates the conditions as for anyone).
   */
  automates(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type !== 'AUTOMATION' || ticket.productId === null || ticket.ownerTeamId === null) return false;
    return actor.productId === ticket.productId;
  }

  /**
   * ADR-0126 §2: whether an integration acts on the ticket: one of the product its connection is linked to, never more (golden rule 9), and never one in triage.
   * Every other actor answers no, a monitoring tool too: it has no product (ADR-0173 §6). Only `TransitionTicket` (through `canTransition`) and `AddInternalNote` ask it.
   */
  integrates(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type !== 'INTEGRATION' || actor.integration !== 'LINEAR' || ticket.productId === null || ticket.ownerTeamId === null) return false;
    return actor.productId === ticket.productId;
  }

  /**
   * ADR-0063 §1, ADR-0121 §2: an agent with any role in the product of a ticket that has one and its owner team (a ticket in triage is the triage team's,
   * ADR-0051), VIEWER included. Only reads ask this.
   */
  private isProductReader(actor: ActorRef, ticket: Ticket): boolean {
    if (actor.type !== 'AGENT' || ticket.productId === null || ticket.ownerTeamId === null) return false;
    return roleIn(actor, ticket.productId).isSome();
  }

  /** ADR-0063 §2, §3 with ADR-0121 §3: a product reader with at least `AGENT`; the product-wide writes (priority, topic, fields, tags, assignee) ask this. */
  private isProductWorker(actor: ActorRef, ticket: Ticket): boolean {
    if (!this.isProductReader(actor, ticket) || actor.type !== 'AGENT') return false;
    return roleIn(actor, ticket.productId as string).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false);
  }
}
