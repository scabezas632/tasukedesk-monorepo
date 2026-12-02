import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidPersonalAccessTokenDataError, PersonalAccessTokenLimitReachedError, PersonalAccessTokensDisabledError } from '../domain/personal-access-token.errors.js';
import type { PersonalAccessTokenNotAllowedError } from '../domain/personal-access-token.errors.js';
import { PersonalAccessToken } from '../domain/personal-access-token.js';
import type { PersonalAccessTokenRepository } from '../domain/personal-access-token.repository.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { PersonalAccessTokenSecrets } from './ports/personal-access-token-secrets.js';
import type { PersonalAccessTokenSwitch } from './ports/personal-access-token-switch.js';
import type { PersonalAccessTokenPolicy } from './personal-access-token.policy.js';

/** ADR-0131 §3: the lifetimes the agent can choose, in days; `null` is no expiry. */
export const PERSONAL_ACCESS_TOKEN_EXPIRY_DAYS = [30, 90, 365] as const;
export const DEFAULT_PERSONAL_ACCESS_TOKEN_EXPIRY_DAYS = 90;
/** ADR-0131 §4: the most active tokens an agent holds. */
export const MAX_ACTIVE_PERSONAL_ACCESS_TOKENS = 10;

const DAY_MS = 86_400_000;

export interface CreatePersonalAccessTokenCommand {
  readonly actor: ActorRef;
  /** What the token is for. */
  readonly name: string;
  /** 30, 90 or 365 days, or `null` for no expiry; 90 when it is not given. */
  readonly expiresInDays?: number | null | undefined;
  readonly correlationId?: string;
}

export interface CreatedPersonalAccessToken {
  readonly personalAccessTokenId: string;
  /** The plaintext token, `tsp_<prefix>_<secret>`. This is the only time it exists: it is never stored, listed, recorded or logged. */
  readonly token: string;
  readonly prefix: string;
  readonly expiresAt: Date | null;
}

export type CreatePersonalAccessTokenError =
  | InsufficientRoleError | PersonalAccessTokenNotAllowedError | PersonalAccessTokensDisabledError | InvalidPersonalAccessTokenDataError | PersonalAccessTokenLimitReachedError | ConcurrencyError;

/**
 * ADR-0131 §3, §4, §5: an active agent that signed in through the panel (never one that came with a token) creates a token for itself, while the organization has the
 * tokens turned on, up to 10 active ones. The policy decides first, so a caller that may not create learns nothing of the switch. The creation is audited by its event, which
 * carries no secret, hash or name.
 *
 * The limit is soft: the count and the insert run in one transaction, but two creations at the same instant can both count nine and both insert, leaving eleven. That costs
 * nothing (every token is the agent's own and revocable) and a lock would serialize every creation of the organization for it; the next creation is refused as usual.
 */
export class CreatePersonalAccessToken {
  constructor(
    private readonly tokens: PersonalAccessTokenRepository,
    private readonly secrets: PersonalAccessTokenSecrets,
    private readonly switchOf: PersonalAccessTokenSwitch,
    private readonly policy: PersonalAccessTokenPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreatePersonalAccessTokenCommand): Promise<Result<CreatedPersonalAccessToken, CreatePersonalAccessTokenError>> {
    const allowed = this.policy.ownTokens(command.actor);
    if (allowed.isErr()) return allowed;
    const actor = allowed.unwrap();
    const days = command.expiresInDays === undefined ? DEFAULT_PERSONAL_ACCESS_TOKEN_EXPIRY_DAYS : command.expiresInDays;
    if (days !== null && !(PERSONAL_ACCESS_TOKEN_EXPIRY_DAYS as readonly number[]).includes(days)) return Err(new InvalidPersonalAccessTokenDataError('expiresInDays'));
    if (!(await this.switchOf.isOn())) return Err(new PersonalAccessTokensDisabledError());
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    const expiresAt = days === null ? null : new Date(ctx.now.getTime() + days * DAY_MS);
    // The driver may re-run the callback after a transient error: a fresh secret and aggregate per attempt, and only the attempt that commits reaches the caller.
    return this.unitOfWork.run(async (): Promise<Result<CreatedPersonalAccessToken, CreatePersonalAccessTokenError>> => {
      if ((await this.tokens.countActiveOfAgent(actor.agentId, ctx.now)) >= MAX_ACTIVE_PERSONAL_ACCESS_TOKENS) return Err(new PersonalAccessTokenLimitReachedError(MAX_ACTIVE_PERSONAL_ACCESS_TOKENS));
      const generated = this.secrets.generate();
      const issued = PersonalAccessToken.issue({ agentId: actor.agentId, name: command.name, prefix: generated.prefix, secretHash: generated.secretHash, expiresAt }, ctx);
      if (issued.isErr()) return issued;
      const token = issued.unwrap();
      const saved = await this.tokens.save(token);
      if (saved.isErr()) return saved;
      return Ok({ personalAccessTokenId: token.id, token: generated.plaintext, prefix: generated.prefix, expiresAt });
    });
  }
}
