import type { AgentMe, ProductAgent } from '@tasuke/sdk';
import type { Lookup } from './directory';
import { agentsMeFirst, UNKNOWN } from './directory';
import { administersProduct } from './navigation';

/** The facts of a ticket the panel needs to decide what to offer. */
export interface TicketFacts {
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly assigneeId: string | null;
  readonly statusCategory: string;
  readonly discard: unknown;
  /** Present when the ticket is an internal request whose original customer is known (ADR-0147): the customer shown is then not its contact. */
  readonly originCustomer?: unknown;
  /** Present (true) when the ticket's mailbox is READ_ONLY (decision of 2026-10-12): nothing can be sent to the customer. */
  readonly mailboxReadOnly?: true;
  /** Present (true) when the agent sees the ticket through an escalation of their team (ADR-0055 §6): they read it and change only its topic, priority and assignee (ADR-0063 §1). */
  readonly escalationAccess?: true;
  /** Present (true) when the agent reads the ticket as an agent of its product outside the owner team (ADR-0063 §1): they change its topic, priority and assignee only. */
  readonly productAccess?: true;
  /** Present (true) when the agent is the current assignee outside the owner team (ADR-0063 §7): they also add notes and attachments, move and split the ticket. */
  readonly assigneeAccess?: true;
  /** Present (true) when the agent reads the ticket and writes nothing of it, a VIEWER of its product (ADR-0121 §5): the panel offers no change at all. */
  readonly readOnlyAccess?: true;
  /** Present when the personal data of the ticket was erased (ADR-0191 §4): only its figures are left, and the API refuses every change of it. */
  readonly erasedAt?: string;
  /** Present when the data of the ticket are frozen (ADR-0191 §5): the API refuses every change of it too, to whoever reads it included. */
  readonly frozenAt?: string;
}

/** Every capability off: what a read-only ticket offers (ADR-0121), and an erased or a frozen one (ADR-0191). */
const NOTHING = {
  subject: false,
  triage: false,
  tags: false,
  createTag: false,
  reply: false,
  replyLocked: false,
  note: false,
  split: false,
  transition: false,
  discard: false,
  surveySuppress: false,
  restore: false,
  escalate: false,
  linkCompany: false,
} as const satisfies Record<string, false>;

/**
 * What the panel OFFERS on a ticket, from `GET /v1/me` and the ticket itself (docs/04, ADR-0017, ADR-0063): a ticket that is discarded or closed offers no change; the topic, the priority
 * and the assignee (`triage`) are offered to every agent of the product who sees it; the notes, the moves and the split to whoever works it (the owner team, a supervisor, the current
 * assignee); the help desk edits (subject, discard, restore, reply, escalate) stay the owner team's. This only hides what the API would refuse; the API decides, and a refusal is shown
 * as what it is.
 */
export function capabilitiesOf(me: AgentMe, ticket: TicketFacts) {
  // ADR-0121 §3, §5: a ticket the API marks read-only offers nothing, whatever else the view or the agent's memberships say; attachments are still downloaded.
  if (ticket.readOnlyAccess === true || ticket.erasedAt !== undefined || ticket.frozenAt !== undefined) return NOTHING;
  const discarded = ticket.discard !== null;
  const open = !discarded && ticket.statusCategory !== 'CLOSED';
  // ADR-0055 §6 and ADR-0063 §1: through an escalation, or as an agent of the product, the ticket is read; the owner team and a supervisor work it (`viewerOf` of the API).
  const viewer = ticket.escalationAccess !== true && ticket.productAccess !== true;
  // ADR-0063 §7: the current assignee works it too, whatever their team (`workerOf`).
  const worker = viewer || ticket.assigneeAccess === true;
  const ownerTeam = viewer && me.teamIds.includes(ticket.ownerTeamId);
  const modifiable = open && worker;
  return {
    /** The subject is the help desk's wording (ADR-0039, ADR-0063 §4): the owner team's only. */
    subject: open && ownerTeam,
    /**
     * Topic, priority and assignee (ADR-0063 §1-§3): every agent of the product who sees the ticket, a specialist who sees it through an escalation included (they always have a role in
     * the product, ADR-0055 §6; docs/04 «Ver el ticket derivado»).
     */
    triage: open && (worker || ticket.productAccess === true || ticket.escalationAccess === true),
    /**
     * The tags (ADR-0091 §2): the same agents who change the topic, everyone who sees the ticket through a role in its product (`readerOf`). Unlike the topic, a closed or discarded
     * ticket takes them too: tagging is not work and never reopens it.
     */
    tags: worker || ticket.productAccess === true || ticket.escalationAccess === true,
    /** ADR-0091 §1: the administrator of the ticket's product may also create a tag from the ticket's selector, by typing a new name. */
    createTag: administersProduct(me, ticket.productId),
    /** Golden rule 1: only the members of the owner help desk team write to the customer, whatever their role. The API decides; this hides what it would refuse. */
    reply: open && ownerTeam && ticket.mailboxReadOnly !== true,
    /** The owner team would reply, but the ticket's mailbox is READ_ONLY: the composer is shown locked, with why. The API refuses (409 `MAILBOX_READ_ONLY`). */
    replyLocked: open && ownerTeam && ticket.mailboxReadOnly === true,
    note: modifiable,
    split: modifiable,
    transition: modifiable,
    discard: open && ownerTeam && ticket.statusCategory === 'NEW',
    /** ADR-0086 §4: skip the satisfaction survey for this ticket — owner help desk only. */
    surveySuppress: open && ownerTeam,
    restore: discarded && ownerTeam,
    /** «Derivar» (ADR-0055 §1): offered to the owner help desk; on a ticket that takes no escalation it is shown disabled, with why (`notEscalatableReason`). */
    escalate: ownerTeam,
    // The customer belongs to the product, not to this ticket: the administrator of the product links them whatever the state of the ticket.
    // ADR-0147 §4: never beside the original customer of an internal request, whose contact is the agent who opened it.
    linkCompany: viewer && administersProduct(me, ticket.productId) && ticket.originCustomer === undefined,
  };
}

/**
 * Who the ticket can be given to (ADR-0063 §3, ADR-0121 §4): every active agent with at least AGENT in its product (`assignableAgents`), the agent included, whatever their team; nobody when the agent cannot triage it. A current
 * assignee who is no longer active stays in the list, marked inactive, so the choice still says who has the ticket.
 */
export function assignTargets(me: AgentMe, ticket: TicketFacts, lookup: Lookup): ProductAgent[] {
  if (!capabilitiesOf(me, ticket).triage) return [];
  const agents = agentsMeFirst(lookup.assignableAgents(), me.id); // ADR-0134 §3
  if (ticket.assigneeId === null || agents.some((agent) => agent.id === ticket.assigneeId)) return agents;
  return [...agents, { id: ticket.assigneeId, displayName: lookup.agentName(ticket.assigneeId) ?? UNKNOWN, active: false }];
}
