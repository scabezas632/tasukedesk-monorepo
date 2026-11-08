import type { LinkedIdentity } from '../../domain/agent.js';

/** When one linked identity of an agent last signed in (ADR-0102 §4.2). */
export interface IdentitySignIn {
  readonly provider: string;
  /** Opaque, possibly personal: matched against the agent's identities, never logged, never answered. */
  readonly subject: string;
  readonly at: Date;
}

/**
 * ADR-0102 §4.2: the last sign-in of each linked identity, one row per identity of an agent in the organization of the work in progress. A sign-in is a panel session
 * opened with that identity (ADR-0040): the bridge, the OIDC code flow, an invitation redeemed; a refresh, the token exchange and a link are none.
 *
 * Kept apart from the agent on purpose: a save of the agent rewrites its identities, so an instant kept there would be lost to a concurrent save. It is security data,
 * not personalization: the erasure of the profile (§9.2) keeps it, and it goes when the agent no longer holds the identity (`forget`, on unlink).
 */
export interface AgentSignIns {
  /** Notes that `identity` of the agent signed in at `at`. Idempotent per identity; an earlier instant never replaces a later one. */
  record(agentId: string, identity: LinkedIdentity, at: Date): Promise<void>;
  /** The last sign-in of each identity of the agent that has one, in no particular order. */
  of(agentId: string): Promise<readonly IdentitySignIn[]>;
  /** Drops the rows of these identities of the agent. One without a row, or none at all, is no error. Joins the unit of work it is called in. */
  forget(agentId: string, identities: readonly LinkedIdentity[]): Promise<void>;
}
