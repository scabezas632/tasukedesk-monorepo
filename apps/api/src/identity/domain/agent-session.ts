import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import type { DomainEvent } from '../../shared/kernel/domain-event.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidAgentSessionDataError, SessionTokenRejectedError } from './identity.errors.js';
import type { SessionTokenVerdict } from './identity.errors.js';

export const AGENT_SESSION_STARTED = 'identity.agent-session-started';
export const AGENT_SESSION_REVOKED = 'identity.agent-session-revoked';

/** How long the token that was just replaced is not taken as theft: presenting it again is answered with the same successor (R4 revised, ADR-0040): a refresh whose answer was lost is repeated with the token it used. */
export const REFRESH_GRACE_SECONDS = 30;
/** Retired tokens that are remembered per session, newest last. A refresh every few minutes over the longest session is far under it; an older token is unknown, not reuse. */
export const MAX_RETIRED_HASHES = 100;

export const SessionRevocationReason = {
  LOGOUT: 'LOGOUT',
  AGENT_DEACTIVATED: 'AGENT_DEACTIVATED',
  REUSE_DETECTED: 'REUSE_DETECTED',
  AGENT_UNAVAILABLE: 'AGENT_UNAVAILABLE',
  /** The provider it was opened through was disabled or deleted, or is not usable any more when it is refreshed (ADR-0046 §12). */
  PROVIDER_DISABLED: 'PROVIDER_DISABLED',
} as const;
export type SessionRevocationReason = (typeof SessionRevocationReason)[keyof typeof SessionRevocationReason];

export interface AgentSessionPolicy {
  /** The absolute life of a session, counted from its opening. */
  readonly maxSeconds: number;
  /** How long a session lives without a refresh. */
  readonly idleSeconds: number;
}

export interface AgentSessionSnapshot {
  id: string;
  version: number;
  agentId: string;
  /** The identity that opened the session (provider name and subject at that provider): the refresh asks again whether the agent still holds it. The subject is opaque, possibly personal, and never in an event. */
  provider: string;
  subject: string;
  createdAt: Date;
  absoluteExpiresAt: Date;
  idleExpiresAt: Date;
  /** SHA-256 (hex) of the current refresh token. The token is shown once and kept nowhere. */
  tokenHash: string;
  /** Hashes of the tokens this session replaced, oldest first, at most `MAX_RETIRED_HASHES`. */
  retiredHashes: string[];
  /** When the session last rotated, that is, when the token retired last was retired: the grace window of `REFRESH_GRACE_SECONDS` counts from it. */
  rotatedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: SessionRevocationReason | null;
  /**
   * ADR-0102 §2.7: the `picture` claim of a sign-in through a trusted provider, an https URL, so «use the photo of my account» can fetch it once while the session
   * lives. Never in an event, a log or a response; absent on sessions opened before it, through the bridge, or when the claim was missing or unusable.
   */
  pictureUrl?: string;
}

export interface OpenAgentSessionInput {
  readonly agentId: string;
  readonly provider: string;
  readonly subject: string;
  readonly tokenHash: string;
  /** The provider's picture claim, as it came: kept only when it is a usable https URL (`providerPictureUrlOf`); anything else is dropped, never a refusal. */
  readonly pictureUrl?: string | undefined;
}

/** The longest picture URL a session keeps: the claim is the provider's, and a URL that long is no photo link. */
export const MAX_PICTURE_URL_LENGTH = 2048;

/** The claim as an https URL without credentials, or nothing: an unusable picture is never a reason to refuse a sign-in (ADR-0102 §2.7). */
export function providerPictureUrlOf(claim: string | undefined): string | undefined {
  if (claim === undefined || claim.length > MAX_PICTURE_URL_LENGTH || !URL.canParse(claim)) return undefined;
  const url = new URL(claim);
  return url.protocol === 'https:' && url.username === '' && url.password === '' && url.hostname !== '' ? claim : undefined;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PROVIDER = /^[a-z][a-z0-9-]{1,31}$/;

/**
 * The server-side session behind the panel BFF's refresh token (ADR-0040, amending ADR-0016). It holds hashes of the refresh tokens, never a token, and its events carry ids and
 * the reason only (golden rules 7 and 10). A refresh token is used once: each refresh retires it and issues the next (`rotate`). Presenting a retired one is theft or a bug, so the
 * session is revoked, except in the grace window after a rotation, where it is only refused. Concurrent refreshes of one session are serialized by the repository's version check: the
 * loser reloads and finds its token retired a moment ago. The session is checked against the agent on every refresh (the use case): this aggregate knows only its own rules.
 */
export class AgentSession extends AggregateRoot<string> {
  private constructor(private state: AgentSessionSnapshot) {
    super(state.id, state.version);
  }

  static open(input: OpenAgentSessionInput, policy: AgentSessionPolicy, ctx: DomainContext): Result<AgentSession, InvalidAgentSessionDataError> {
    if (!isCanonicalUuid(input.agentId)) return Err(new InvalidAgentSessionDataError('agentId'));
    if (!PROVIDER.test(input.provider)) return Err(new InvalidAgentSessionDataError('provider'));
    if (input.subject === '') return Err(new InvalidAgentSessionDataError('subject'));
    if (!SHA256_HEX.test(input.tokenHash)) return Err(new InvalidAgentSessionDataError('tokenHash'));
    const pictureUrl = providerPictureUrlOf(input.pictureUrl);
    const session = new AgentSession({
      id: ctx.nextId(),
      version: 0,
      agentId: input.agentId,
      provider: input.provider,
      subject: input.subject,
      createdAt: ctx.now,
      absoluteExpiresAt: after(ctx.now, policy.maxSeconds),
      idleExpiresAt: after(ctx.now, policy.idleSeconds),
      tokenHash: input.tokenHash,
      retiredHashes: [],
      rotatedAt: null,
      revokedAt: null,
      revokedReason: null,
      ...(pictureUrl === undefined ? {} : { pictureUrl }),
    });
    session.record(eventOf(AGENT_SESSION_STARTED, { type: 'AgentSession', id: session.id, productId: null }, { sessionId: session.id, agentId: input.agentId, provider: input.provider }, ctx));
    return Ok(session);
  }

  static fromSnapshot(snapshot: AgentSessionSnapshot): AgentSession {
    return new AgentSession({ ...snapshot, retiredHashes: [...snapshot.retiredHashes] });
  }

  /** What `presented` is for this session as of `now`. Pure: the caller acts on the verdict (a reuse revokes the session, a rotation records nothing). */
  verdictFor(presented: string, now: Date): SessionTokenVerdict {
    const { state } = this;
    if (state.revokedAt !== null) return 'REVOKED';
    const known = presented === state.tokenHash || state.retiredHashes.includes(presented);
    if (!known) return 'UNKNOWN';
    if (now >= state.absoluteExpiresAt || now >= state.idleExpiresAt) return 'EXPIRED';
    if (presented === state.tokenHash) return 'REFRESHABLE';
    const lastRetired = state.retiredHashes[state.retiredHashes.length - 1];
    const inGrace = state.rotatedAt !== null && now.getTime() - state.rotatedAt.getTime() <= REFRESH_GRACE_SECONDS * 1000;
    return presented === lastRetired && inGrace ? 'ROTATED_RECENTLY' : 'REUSED';
  }

  /** Retires the current token and installs the next, sliding the idle expiry. It records no event: a refresh is not audited (ADR-0040). Only the CURRENT token rotates. */
  rotate(presented: string, nextHash: string, policy: AgentSessionPolicy, ctx: DomainContext): Result<void, SessionTokenRejectedError | InvalidAgentSessionDataError> {
    const verdict = this.verdictFor(presented, ctx.now);
    if (verdict !== 'REFRESHABLE') return Err(new SessionTokenRejectedError(verdict));
    if (!SHA256_HEX.test(nextHash)) return Err(new InvalidAgentSessionDataError('tokenHash'));
    const retiredHashes = [...this.state.retiredHashes, this.state.tokenHash].slice(-MAX_RETIRED_HASHES);
    this.state = { ...this.state, tokenHash: nextHash, retiredHashes, rotatedAt: ctx.now, idleExpiresAt: after(ctx.now, policy.idleSeconds) };
    return Ok(undefined);
  }

  /**
   * The answer of a refresh can be lost (a timeout, a dropped connection, a crash), and its caller repeats it with the token it used; a slow original can also finish after its retry
   * (R4 revised, ADR-0040, second modification). The successor of a token is DERIVED from a server secret, so the repetition is answered with that same successor and the session does not
   * change: no second rotation, nothing retired, no fork of the chain. This confirms that `presented` is the token retired last, still inside the grace window, and that the current token
   * is the successor the caller derived for it (`successorHash`); anything else is refused, changing nothing: another retired token or the same one after the window is reuse (the use
   * case revokes), and a current token that is not the derived successor (the secret changed since) simply cannot be replayed.
   */
  confirmGraceReplay(presented: string, successorHash: string, now: Date): Result<void, SessionTokenRejectedError> {
    const verdict = this.verdictFor(presented, now);
    if (verdict !== 'ROTATED_RECENTLY') return Err(new SessionTokenRejectedError(verdict));
    return this.state.tokenHash === successorHash ? Ok(undefined) : Err(new SessionTokenRejectedError('SUCCESSOR_MISMATCH'));
  }

  /** Idempotent: revoking a revoked session changes nothing and records nothing. */
  revoke(reason: SessionRevocationReason, ctx: DomainContext): Result<void, never> {
    if (this.state.revokedAt !== null) return Ok(undefined);
    this.state = { ...this.state, revokedAt: ctx.now, revokedReason: reason };
    this.record(AgentSession.revocationEvent({ sessionId: this.id, agentId: this.state.agentId }, reason, ctx));
    return Ok(undefined);
  }

  /**
   * The event of a session that ended before its time, the same whether one session was revoked (`revoke`) or a repository revoked many at once without loading them
   * (a provider disabled, ADR-0046 §12): ids and the reason only.
   */
  static revocationEvent(session: { readonly sessionId: string; readonly agentId: string }, reason: SessionRevocationReason, ctx: DomainContext): DomainEvent {
    return eventOf(AGENT_SESSION_REVOKED, { type: 'AgentSession', id: session.sessionId, productId: null }, { sessionId: session.sessionId, agentId: session.agentId, reason }, ctx);
  }

  get agentId(): string {
    return this.state.agentId;
  }

  /** Whether the session is still usable as of `now`: not revoked, not past either expiry. */
  isOpenAt(now: Date): boolean {
    const { state } = this;
    return state.revokedAt === null && now < state.absoluteExpiresAt && now < state.idleExpiresAt;
  }

  toSnapshot(): AgentSessionSnapshot {
    return { ...this.state, version: this.version, retiredHashes: [...this.state.retiredHashes] };
  }
}

const after = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);
