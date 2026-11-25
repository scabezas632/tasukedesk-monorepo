import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';

type Agent = Extract<ActorRef, { type: 'AGENT' }>;

/** What a policy reads of an escalation: its product, the help desk that escalated, and the team and taker of its current leg. */
export interface EscalationParties {
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly teamId: string;
  readonly takerId: string | null;
}

const isAgent = (actor: ActorRef): actor is Agent => actor.type === 'AGENT';

/**
 * An agent with at least AGENT in the product and a member of the team. Roles and teams come from Tasuke (golden rule 9), never from a token. A VIEWER never
 * belongs to a team (ADR-0121 §4), and is not taken for a member if data said it did.
 */
const memberOf = (actor: ActorRef, productId: string, teamId: string): actor is Agent =>
  isAgent(actor) && roleIn(actor, productId).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false) && actor.teamIds.includes(teamId);

const supervises = (actor: ActorRef, productId: string): actor is Agent => isAgent(actor) && roleIn(actor, productId).map((role) => hasAtLeast(role, 'SUPERVISOR')).unwrapOr(false);

/**
 * Who does what with an escalation (ADR-0017, ADR-0025, ADR-0055 §1). Pure: roles and team memberships come from the `ActorRef` the guards built from Tasuke.
 * The SAME rules whatever the channel (panel, Slack later): authorization lives here and in the use cases, never in an adapter (golden rule 3).
 *
 * - The help desk that owns the ticket (`ownerTeamId`) escalates and answers information requests.
 * - Any active member of the team of the CURRENT leg takes, asks for information, redirects and returns.
 * - Both sides, the help desk that owns the ticket and the team of the current leg, add notes (ADR-0056 §1, amending ADR-0055 §6).
 * - Only the agent who took the current leg, or a member of its team with SUPERVISOR or more in the product, resolves.
 * - Choosing who holds it (assigning, reassigning) and releasing it: any member of the team of the current leg, or a SUPERVISOR or more of the product even
 *   outside that team (ADR-0071 §2, §9). Never the help desk for being it.
 * - Reading an escalation: those two teams and the SUPERVISORs of the product (who see every team of it, ADR-0017). Nobody else learns it exists.
 */
export class EscalationPolicy {
  /** A member of the help desk that owns the ticket (ADR-0025): it escalates and answers the questions of the target team. */
  isHelpDesk(actor: ActorRef, ticket: { readonly productId: string; readonly ownerTeamId: string }): boolean {
    return memberOf(actor, ticket.productId, ticket.ownerTeamId);
  }

  /** A member of the team the escalation is at now. A team it was redirected away from is no longer it. */
  isTargetMember(actor: ActorRef, escalation: EscalationParties): boolean {
    return memberOf(actor, escalation.productId, escalation.teamId);
  }

  /** ADR-0056 §1: the two sides of the conversation, never a supervisor who only reads it. Whether the escalation is open is the aggregate's to say. */
  canAddNote(actor: ActorRef, escalation: EscalationParties): boolean {
    return this.isHelpDesk(actor, escalation) || this.isTargetMember(actor, escalation);
  }

  canResolve(actor: ActorRef, escalation: EscalationParties): boolean {
    if (!memberOf(actor, escalation.productId, escalation.teamId)) return false;
    return (escalation.takerId !== null && actor.agentId === escalation.takerId) || supervises(actor, escalation.productId);
  }

  /** ADR-0071 §2: who may choose who holds the escalation. Whom they may choose (an active member of the team) is the use case's. */
  canAssign(actor: ActorRef, escalation: EscalationParties): boolean {
    return this.isTargetMember(actor, escalation) || supervises(actor, escalation.productId);
  }

  /** ADR-0071 §9: the same people who assign it release it; limiting it to who holds it would protect nothing, since they can reassign it. */
  canRelease(actor: ActorRef, escalation: EscalationParties): boolean {
    return this.canAssign(actor, escalation);
  }

  canRead(actor: ActorRef, escalation: EscalationParties): boolean {
    return this.isHelpDesk(actor, escalation) || this.isTargetMember(actor, escalation) || supervises(actor, escalation.productId);
  }

  /** The queue of a team (the escalations at it now): its members and the SUPERVISORs of its product. */
  canReadQueue(actor: ActorRef, team: { readonly id: string; readonly productId: string }): boolean {
    return memberOf(actor, team.productId, team.id) || supervises(actor, team.productId);
  }
}
