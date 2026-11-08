import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { LinkedIdentity } from '../domain/agent.js';
import type { AgentAvatar } from '../domain/agent-avatar.js';
import { managesDisplayName } from '../domain/agent-identity-provider.js';
import type { ProviderKind } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentPreferences } from '../domain/agent-preferences.js';
import type { SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError } from '../domain/identity.errors.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';
import type { AgentSignIns, IdentitySignIn } from './ports/agent-sign-ins.js';

export interface GetOwnProfileQuery {
  readonly actor: ActorRef;
  /** The identity the request's panel session signed in with; `null` when its token names no open session (issued before the `sid` claim, or by the exchange). */
  readonly currentSession: LinkedIdentity | null;
}

/** A linked identity as the agent reads it (ADR-0102 §4.2): the provider and its kind, never the subject. */
export interface ProfileIdentity {
  readonly provider: string;
  /** `null` (and `kind` too) for a provider deleted since: that identity can never sign in again. */
  readonly providerDisplayName: string | null;
  readonly kind: ProviderKind | null;
  /** §4.3: where the account is managed at that provider, when it has one. */
  readonly accountManagementUrl: string | null;
  /** Whether the request's session signed in with it (it cannot be unlinked). */
  readonly current: boolean;
  /**
   * §4.2: when a panel session was last opened with it; `null` when none was recorded (never since this was kept, or never at all). Left out when the sign-ins could
   * not be read: unknown, which is not «none recorded».
   */
  readonly lastSignInAt?: Date | null;
}

export interface OwnProfile {
  readonly id: string;
  readonly displayName: string;
  /** §3.1: the provider whose sign-in sets the name (the session's when it manages it, else the first linked one that does); `null` when none syncs it (§3.3). */
  readonly displayNameProvider: string | null;
  /** §3.7: personal data, read by the agent itself only. */
  readonly email: string | null;
  readonly avatar: AgentAvatar | null;
  readonly preferences: AgentPreferences;
  readonly identities: readonly ProfileIdentity[];
}

export type GetOwnProfileError = SelfOnlyOperationError | AgentNotFoundError;

/** ADR-0102 §1, §8 (`GET /v1/me/profile`): what the profile page needs, for the agent itself only (golden rule 9: the policy decides, not the guard). */
export class GetOwnProfile {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'list'>,
    private readonly signIns: Pick<AgentSignIns, 'of'>,
    /** Says that the sign-ins could not be read (§4.2), with the agent's id only. */
    private readonly logger: AppLogger,
  ) {}

  async execute(query: GetOwnProfileQuery): Promise<Result<OwnProfile, GetOwnProfileError>> {
    const agentId = query.actor.type === 'AGENT' ? query.actor.agentId : '';
    const allowed = this.policy.ownProfile(query.actor, agentId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadAgent(this.agents, agentId);
    if (loaded.isErr()) return loaded;
    const agent = loaded.unwrap().toSnapshot();
    const providers = new Map((await this.providers.list()).map((provider) => [provider.slug, provider]));
    const session = query.currentSession;
    const signIns = await this.signInsOf(agent.id);
    // Read for the identities the agent holds now, by provider AND subject: a row left for one it no longer holds never surfaces, not even on another account it holds at that provider.
    const lastSignInOf = (identity: LinkedIdentity): Pick<ProfileIdentity, 'lastSignInAt'> =>
      signIns === null ? {} : { lastSignInAt: signIns.find((signIn) => signIn.provider === identity.provider && signIn.subject === identity.subject)?.at ?? null };
    const identities = agent.identities.map((identity): ProfileIdentity => {
      const provider = providers.get(identity.provider);
      return {
        provider: identity.provider,
        providerDisplayName: provider?.displayName ?? null,
        kind: provider?.kind ?? null,
        accountManagementUrl: provider?.accountManagementUrl() ?? null,
        current: session !== null && session.provider === identity.provider && session.subject === identity.subject,
        ...lastSignInOf(identity),
      };
    });
    const managing = identities.filter((identity) => identity.kind !== null && managesDisplayName(identity.kind));
    const source = managing.find((identity) => identity.current) ?? managing[0];
    return Ok({
      id: agent.id,
      displayName: agent.displayName,
      displayNameProvider: source?.provider ?? null,
      email: agent.email,
      avatar: agent.avatar,
      preferences: agent.preferences,
      identities,
    });
  }

  /**
   * §4.2: the instants are a detail of the page, so a store that does not answer never fails the profile: `null` here, no `lastSignInAt` in the answer, and that is
   * said once with the agent's id only, never a subject, an e-mail or a name (golden rule 7).
   */
  private async signInsOf(agentId: string): Promise<readonly IdentitySignIn[] | null> {
    try {
      return await this.signIns.of(agentId);
    } catch {
      this.logger.warn('agent_sign_ins_not_read', { agentId });
      return null;
    }
  }
}
