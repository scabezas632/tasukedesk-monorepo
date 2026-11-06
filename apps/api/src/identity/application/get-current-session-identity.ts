import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';

/** The identity a panel session was opened with: what `UnlinkOwnIdentity` protects (`currentSession`) and where «use the photo of my account» comes from. */
export interface CurrentSessionIdentity {
  readonly provider: string;
  /** Opaque, possibly personal: never logged, never in a response. */
  readonly subject: string;
  /** ADR-0102 §2.7: the https picture of a trusted sign-in, when it brought one. Never logged, never in a response. */
  readonly pictureUrl?: string;
}

export interface GetCurrentSessionIdentityQuery {
  readonly actor: ActorRef;
  /** The session the access token of the request names (`sid`); the caller's text, so anything may come. */
  readonly sessionId: string;
}

/**
 * ADR-0102 §4, §2.7: which identity the request of the panel signed in with, read from the session its access token names. Only the agent's own session that is
 * still open answers; another agent's, a revoked or expired one, a token of the exchange (no session) and a value that is not an id answer nothing, the same
 * nothing, so the caller refuses as it would for a sign-in without that identity.
 */
export class GetCurrentSessionIdentity {
  constructor(
    private readonly sessions: Pick<AgentSessionRepository, 'findById'>,
    private readonly clock: Clock,
  ) {}

  async execute(query: GetCurrentSessionIdentityQuery): Promise<Option<CurrentSessionIdentity>> {
    if (query.actor.type !== 'AGENT') return None;
    const id = canonicalUuid(query.sessionId);
    if (id === undefined) return None;
    const found = await this.sessions.findById(id);
    if (found.isNone()) return None;
    const session = found.unwrap();
    if (session.agentId !== query.actor.agentId || !session.isOpenAt(this.clock.now())) return None;
    const { provider, subject, pictureUrl } = session.toSnapshot();
    return Some({ provider, subject, ...(pictureUrl === undefined ? {} : { pictureUrl }) });
  }
}
