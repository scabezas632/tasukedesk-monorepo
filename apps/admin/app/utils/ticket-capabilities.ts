import type { AgentMe, ProductAgent } from '@tasuke/sdk';
import type { Lookup } from './directory';
import { administersProduct } from './navigation';

/** The facts of a ticket the panel needs to decide what to offer. */
export interface TicketFacts {
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly assigneeId: string | null;
  readonly statusCategory: string;
  readonly discard: unknown;
  /** Present (true) when the ticket's mailbox is READ_ONLY (decision of 2026-10-12): nothing can be sent to the customer. */
  readonly mailboxReadOnly?: true;
  /** Present (true) when the agent sees the ticket only through an escalation of their team (ADR-0055 §6): they read it and change nothing. */
  readonly escalationAccess?: true;
}

/**
 * What the panel OFFERS on a ticket, from `GET /v1/me` and the ticket itself (docs/04, ADR-0017): the help desk edits (subject, priority, discard, restore) are the owner team's,
 * a ticket that is discarded or closed offers no change, and everything else is offered to whoever sees the ticket. This only hides what the API would refuse; the API decides,
 * and a refusal is shown as what it is.
 */
export function capabilitiesOf(me: AgentMe, ticket: TicketFacts) {
  const discarded = ticket.discard !== null;
  // ADR-0055 §6: the target team of an escalation reads the ticket and its conversation, and works on the escalation, never on the ticket.
  const readOnly = ticket.escalationAccess === true;
  const modifiable = !readOnly && !discarded && ticket.statusCategory !== 'CLOSED';
  const ownerTeam = me.teamIds.includes(ticket.ownerTeamId);
  return {
    edit: modifiable && ownerTeam,
    /** Golden rule 1: only the members of the owner help desk team write to the customer, whatever their role. The API decides; this hides what it would refuse. */
    reply: modifiable && ownerTeam && ticket.mailboxReadOnly !== true,
    /** The owner team would reply, but the ticket's mailbox is READ_ONLY: the composer is shown locked, with why. The API refuses (409 `MAILBOX_READ_ONLY`). */
    replyLocked: modifiable && ownerTeam && ticket.mailboxReadOnly === true,
    note: modifiable,
    split: modifiable,
    transition: modifiable,
    discard: modifiable && ownerTeam && ticket.statusCategory === 'NEW',
    restore: !readOnly && discarded && ownerTeam,
    /** «Derivar» (ADR-0055 §1): offered to the owner help desk; on a ticket that takes no escalation it is shown disabled, with why (`notEscalatableReason`). */
    escalate: !readOnly && ownerTeam,
    // The customer belongs to the product, not to this ticket: the administrator of the product links them whatever the state of the ticket.
    linkCompany: !readOnly && administersProduct(me, ticket.productId),
  };
}

/** The agents the ticket can be given to by this agent: they take it for themselves when it is nobody's or theirs; a supervisor gives it to any active member of the owner team. */
export function assignTargets(me: AgentMe, ticket: TicketFacts, lookup: Lookup): ProductAgent[] {
  if (!capabilitiesOf(me, ticket).note) return [];
  const members = lookup.assignableAgents(ticket.ownerTeamId);
  const supervisor = me.memberships.some((membership) => membership.productId === ticket.productId && (membership.role === 'SUPERVISOR' || membership.role === 'PRODUCT_ADMIN'));
  if (supervisor) return members;
  const takesIt = me.teamIds.includes(ticket.ownerTeamId) && (ticket.assigneeId === null || ticket.assigneeId === me.id);
  if (!takesIt) return [];
  return [members.find((agent) => agent.id === me.id) ?? { id: me.id, displayName: me.displayName, active: true }];
}
