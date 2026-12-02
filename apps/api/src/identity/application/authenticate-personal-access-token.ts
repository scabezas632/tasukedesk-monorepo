import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { AuthenticationFailedError } from '../domain/identity.errors.js';
import type { PersonalAccessTokenRepository } from '../domain/personal-access-token.repository.js';
import { ActorRefAssembler } from './actor-ref.assembler.js';
import type { AgentActorRef } from './actor-ref.assembler.js';
import { LAST_USED_INTERVAL_MS } from './authenticate-api-key.js';
import type { PersonalAccessTokenSecrets } from './ports/personal-access-token-secrets.js';
import type { PersonalAccessTokenSwitch } from './ports/personal-access-token-switch.js';

/** Compared when the prefix is unknown, so a miss costs the same comparison as a hit. */
const NO_SUCH_TOKEN_HASH = '0'.repeat(64);

/**
 * ADR-0131 §1, §2: turns a presented personal access token into the AGENT `ActorRef` of its owner (golden rules 3, 9 and 10). The actor is built now, from the agent as Tasuke
 * holds it, never from the token, and it is never the organization's administrator and carries the token marker. Every failure is the same `AuthenticationFailedError`: the
 * reason is for the log, and the caller cannot tell an unknown token from a revoked, expired or disabled one, nor from one whose agent is gone. The tenant is the one the guard
 * resolved from the directory (ADR-0030).
 */
export class AuthenticatePersonalAccessToken {
  /** Last write attempt per token in this process. Bounded by the number of tokens, at most a handful per agent. */
  private readonly lastTouch = new Map<string, number>();

  constructor(
    private readonly tokens: PersonalAccessTokenRepository,
    private readonly secrets: PersonalAccessTokenSecrets,
    private readonly organizationSwitch: PersonalAccessTokenSwitch,
    private readonly agents: AgentRepository,
    private readonly assembler: ActorRefAssembler,
    private readonly clock: Clock,
    /** Receives the failure of a `lastUsedAt` write; it must not log the token (the error never contains it). */
    private readonly onTouchFailed: (error: unknown) => void,
  ) {}

  async execute(presented: string, tenantId: TenantId): Promise<Result<AgentActorRef, AuthenticationFailedError>> {
    const parsed = this.secrets.parse(presented);
    if (parsed === undefined) return Err(new AuthenticationFailedError('MALFORMED_TOKEN'));
    const found = await this.tokens.findByPrefix(parsed.prefix);
    if (found.isNone()) {
      this.secrets.matches(parsed.secretHash, NO_SUCH_TOKEN_HASH);
      return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
    }
    const token = found.unwrap();
    const snapshot = token.toSnapshot();
    if (!this.secrets.matches(parsed.secretHash, snapshot.secretHash)) return Err(new AuthenticationFailedError('BAD_SIGNATURE'));
    if (token.isRevoked()) return Err(new AuthenticationFailedError('KEY_REVOKED'));
    if (!token.isUsableAt(this.clock.now())) return Err(new AuthenticationFailedError('TOKEN_EXPIRED'));
    if (!(await this.organizationSwitch.isOn())) return Err(new AuthenticationFailedError('PERSONAL_ACCESS_TOKENS_DISABLED'));
    const agent = await this.agents.findById(snapshot.agentId);
    const actor = agent.isSome() ? await this.assembler.forPersonalAccessToken(agent.unwrap(), tenantId) : undefined;
    if (actor === undefined || actor.isNone()) return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE')); // unknown and inactive look alike
    this.recordUse(snapshot.id, snapshot.lastUsedAt);
    return Ok(actor.unwrap());
  }

  /** Fire and forget: the request never waits for it and never fails because of it. */
  private recordUse(tokenId: string, storedLastUsedAt: Date | null): void {
    const now = this.clock.now().getTime();
    const last = Math.max(this.lastTouch.get(tokenId) ?? 0, storedLastUsedAt?.getTime() ?? 0);
    if (last !== 0 && now - last < LAST_USED_INTERVAL_MS) return;
    this.lastTouch.set(tokenId, now); // also on failure: a database that is down must not be hammered per request
    // `new Promise` turns a synchronous throw of the port into a rejection too: neither may reach the request.
    new Promise<void>((resolve) => {
      resolve(this.tokens.touchLastUsed(tokenId, new Date(now), new Date(now - LAST_USED_INTERVAL_MS)));
    }).catch(this.onTouchFailed);
  }
}
