import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { AgentSession } from '../domain/agent-session.js';
import type { AgentSessionPolicy } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import type { LinkedIdentity } from '../domain/agent.js';
import { AuthenticationFailedError, TokenExchangeDisabledError } from '../domain/identity.errors.js';
import { releasingOnFailure } from './admit-agent-identity.js';
import type { AdmittedAgent } from './admit-agent-identity.js';
import type { AgentSignIns } from './ports/agent-sign-ins.js';
import type { AgentTokenIssuer } from './ports/agent-tokens.js';
import type { SessionTokens } from './ports/session-tokens.js';
import type { SyncAgentDisplayName } from './sync-agent-display-name.js';

export interface OpenedAgentSession {
  readonly accessToken: string;
  /** Seconds until the access token expires. */
  readonly expiresIn: number;
  /** Shown once. Never logged, never recorded: the session keeps its hash. */
  readonly refreshToken: string;
  /** The latest the session can last, whatever the refreshes: the access token of the last refresh may outlive it by its own lifetime. */
  readonly sessionExpiresAt: Date;
}

/** ADR-0102 §4.2: where the opener notes the sign-in of each identity, and where it says that a note could not be written. */
export interface SignInRecording {
  readonly signIns: Pick<AgentSignIns, 'record'>;
  readonly logger: AppLogger;
}

/**
 * Opens the server-side session of the panel BFF (ADR-0040) for an agent who was let in, whichever door they came through: a provider token (`OpenAgentSession`) or the
 * authorization code flow of an OIDC provider (`CompleteOidcSignIn`, ADR-0046 §3). The access token is issued FIRST and the session saved after, so a token is never handed out
 * for a session that was not stored; the session's own event (`agent-session-started`, ids and the provider) is saved with it.
 */
export class AgentSessionOpener {
  constructor(
    private readonly issuer: AgentTokenIssuer | undefined,
    private readonly sessions: AgentSessionRepository,
    private readonly tokens: SessionTokens,
    private readonly contexts: DomainContextFactory,
    private readonly policy: AgentSessionPolicy,
    /** ADR-0102 §3.2: takes the provider's name of a trusted sign-in once its session is saved. Without it (tests of the session alone) no name is synced. */
    private readonly displayNames?: SyncAgentDisplayName,
    /** ADR-0102 §4.2: notes when each identity last signed in, once its session is saved. Without it (tests of the session alone) nothing is noted. */
    private readonly signIns?: SignInRecording,
  ) {}

  /** Whether sessions can be served here: without a signing key no token can be issued. */
  get enabled(): boolean {
    return this.issuer !== undefined;
  }

  async open(admitted: AdmittedAgent, tenantId: TenantId): Promise<Result<OpenedAgentSession, AuthenticationFailedError | TokenExchangeDisabledError | ConcurrencyError>> {
    const { issuer } = this;
    if (issuer === undefined) return Err(new TokenExchangeDisabledError());
    const { agentId, tenantAdmin, memberships, provider, subject, profile } = admitted;
    const actor: Extract<ActorRef, { type: 'AGENT' }> = { type: 'AGENT', tenantId, agentId, tenantAdmin, memberships: [...memberships], teamIds: [] };
    const ctx = this.contexts.create({ actor });
    // Until the session is written, a failure is not the token's: it is given back, so the same token can be presented again (the refusal below is the safety net of a login that did not happen).
    const prepared = await releasingOnFailure<{ session: AgentSession; access: Awaited<ReturnType<AgentTokenIssuer['issue']>>; refreshToken: string }, AuthenticationFailedError>(admitted, async () => {
      const refresh = this.tokens.generate();
      // What was checked before is valid by construction (a uuid from the store, a configured provider slug, a verified non-empty subject, a SHA-256 digest of our own token), so this
      // refusal is a safety net: an identity the session cannot be made of is a refusal of this login (the same one a token with unusable claims gets), never an exception (a 500).
      // ADR-0102 §2.7: the picture of a trusted sign-in rides on the session; one that is not a usable https URL is dropped by the session, never a refusal.
      const opened = AgentSession.open({ agentId, provider, subject, tokenHash: refresh.hash, pictureUrl: profile?.pictureUrl }, this.policy, ctx);
      if (opened.isErr()) return Err(new AuthenticationFailedError('INVALID_CLAIMS', provider));
      const session = opened.unwrap();
      return Ok({ session, access: await issuer.issue(agentId, tenantId, session.id), refreshToken: refresh.plaintext });
    });
    if (prepared.isErr()) return prepared;
    const { session, access, refreshToken } = prepared.unwrap();
    // The write. A refusal (`Err`) wrote nothing, so the token goes back. A write that FAILED WITHOUT AN ANSWER (it throws) may have been committed: the token stays burned, so that the same
    // token cannot open a second session; the agent signs in again with a fresh token from the provider.
    const saved = await this.sessions.save(session);
    if (saved.isErr()) {
      await admitted.release();
      return saved;
    }
    const stored = session.toSnapshot();
    await this.recordSignIn(agentId, { provider, subject }, stored.createdAt);
    // The sign-in happened: the display name follows the provider's (last sign-in wins). It never fails the sign-in, which is already decided (it logs instead).
    if (profile?.name !== undefined && this.displayNames !== undefined) await this.displayNames.execute({ actor, provider, name: profile.name });
    return Ok({ accessToken: access.accessToken, expiresIn: access.expiresIn, refreshToken, sessionExpiresAt: stored.absoluteExpiresAt });
  }

  /**
   * ADR-0102 §4.2: this session is the identity's sign-in, at the instant it was opened. The sign-in is already decided, so the note never fails it: a store that does not answer
   * is said once, with the agent's id and the provider (a configuration value), never the subject (an external identifier), and the sign-in goes on.
   */
  private async recordSignIn(agentId: string, identity: LinkedIdentity, at: Date): Promise<void> {
    const recording = this.signIns;
    if (recording === undefined) return;
    try {
      await recording.signIns.record(agentId, identity, at);
    } catch {
      recording.logger.warn('agent_sign_in_not_recorded', { agentId, provider: identity.provider });
    }
  }
}
