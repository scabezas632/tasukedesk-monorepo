import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../../shared/kernel/result.js';

/**
 * One invitation to link a code-flow identity to an agent (ADR-0069 §3): only the SHA-256 of the link value, never the value itself. `id` is an id of its own for
 * events and logs, never the digest.
 */
export interface AgentInvitation {
  /** SHA-256, hex, of the link value: how it is kept and compared. */
  readonly digest: string;
  readonly id: string;
  readonly agentId: string;
  /** The code-flow provider the invitation is bound to (ADR-0069 §2). */
  readonly providerId: string;
  /** The agent who issued it. */
  readonly issuedBy: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/**
 * The agent invitations of the organization in context (ADR-0069 §3-§5), at most one live per agent. Every operation joins the unit of work it is called in, so a
 * redeem or a link that rolls back keeps the invitation. An invitation whose `expiresAt` is not after `now` is never answered, whether the TTL index dropped it yet or not.
 */
export interface AgentInvitationStore {
  /**
   * Keeps `invitation` in place of any invitation of its agent, and answers the one it replaced while that was still live at `invitation.createdAt` (ADR-0069 §5).
   * A concurrent issue for the same agent that won the race is a `ConcurrencyError`: nothing of this one is kept.
   */
  issue(invitation: AgentInvitation): Promise<Result<Option<AgentInvitation>, ConcurrencyError>>;
  /** The live invitation whose link value has `digest` (the start of a sign-in, ADR-0069 §6). */
  findValid(digest: string, now: Date): Promise<Option<AgentInvitation>>;
  /** Burns the live invitation of `digest` and answers it. Atomic: of two redeems with one value exactly one gets it (ADR-0069 §7). */
  consume(digest: string, now: Date): Promise<Option<AgentInvitation>>;
  /** Forgets the invitation of `agentId` (revoked, an identity linked by hand, the agent deactivated) and answers it when it was still live (ADR-0069 §5). */
  removeOf(agentId: string, now: Date): Promise<Option<AgentInvitation>>;
  /** When the live invitation of each of `agentIds` that has one expires (the agent read model, ADR-0069 §11). Never the digest. */
  expiriesOf(agentIds: readonly string[], now: Date): Promise<ReadonlyMap<string, Date>>;
}
