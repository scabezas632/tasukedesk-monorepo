import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AVATAR_MAX_SOURCE_BYTES, AVATAR_MAX_UPLOAD_BYTES, avatarImageTypeOf, offersProviderPicture } from '../domain/agent-avatar.js';
import type { AvatarSource } from '../domain/agent-avatar.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { AvatarTooLargeError, InvalidAvatarImageError, ProviderPictureUnavailableError, UnsupportedAvatarTypeError } from '../domain/agent-profile.errors.js';
import type { SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError } from '../domain/identity.errors.js';
import type { AgentAvatarBytes } from './agent-avatar-bytes.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';
import { avatarKeyOf, newAvatarKeyOf } from './ports/agent-avatars.js';
import type { AgentAvatarKey, AgentAvatarStore, AvatarImageNormalizer, NewAvatarKey, NormalizedAvatar, ProviderPictureFetcher } from './ports/agent-avatars.js';

/** The image: the bytes the browser already cropped (§2.1), or the picture claim of the session's provider (§2.7), which the caller read at sign-in. */
export type NewAvatarImage =
  | { readonly kind: 'UPLOAD'; readonly bytes: Uint8Array }
  /** `provider: null`: the token of the request names no session (issued before the `sid` claim), so the sign-in's provider is unknown. */
  | { readonly kind: 'PROVIDER'; readonly provider: string | null; readonly pictureUrl: string | null };

export interface ChangeOwnAvatarCommand {
  readonly actor: ActorRef;
  /** The agent whose image changes: the policy requires it to be the actor. */
  readonly agentId: string;
  readonly image: NewAvatarImage;
  readonly correlationId?: string;
}

export type ChangeOwnAvatarError =
  | SelfOnlyOperationError | AgentNotFoundError | AvatarTooLargeError | UnsupportedAvatarTypeError | InvalidAvatarImageError | ProviderPictureUnavailableError
  | ConcurrencyError | IdentityAlreadyLinkedError;

const isHttpsUrl = (value: string): boolean => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * ADR-0102 §2: the agent's own image. The server trusts neither the crop nor the type: it checks the byte signature, then the normalizer decodes and re-encodes it
 * (square WebP 256 and 64, no metadata). The bytes are put inside the unit of work, after the save, so a committed agent never names missing bytes; the version
 * it replaces is deleted after the commit, and any version written that no committed agent names is left to the orphan sweep (§9.3).
 */
export class ChangeOwnAvatar {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly avatars: AgentAvatarStore,
    private readonly normalizer: AvatarImageNormalizer,
    private readonly pictures: ProviderPictureFetcher,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findBySlug'>,
    private readonly bytes: AgentAvatarBytes,
  ) {}

  async execute(command: ChangeOwnAvatarCommand): Promise<Result<{ readonly avatarVersion: number }, ChangeOwnAvatarError>> {
    const allowed = this.policy.ownProfile(command.actor, command.agentId);
    if (allowed.isErr()) return allowed;
    const source = await this.sourceBytes(command);
    if (source.isErr()) return source;
    const { bytes, origin } = source.unwrap();
    if (avatarImageTypeOf(bytes).isNone()) return Err(new UnsupportedAvatarTypeError());
    const normalized = await this.normalizer.normalize(bytes);
    if (normalized.isErr()) return normalized;
    return this.store(command, origin, normalized.unwrap());
  }

  private async sourceBytes(command: ChangeOwnAvatarCommand): Promise<Result<{ bytes: Uint8Array; origin: AvatarSource }, ChangeOwnAvatarError>> {
    const { image } = command;
    if (image.kind === 'UPLOAD') {
      if (image.bytes.length === 0) return Err(new InvalidAvatarImageError()); // a request without its file
      return image.bytes.length > AVATAR_MAX_UPLOAD_BYTES ? Err(new AvatarTooLargeError()) : Ok({ bytes: image.bytes, origin: { kind: 'UPLOAD' } });
    }
    if (image.provider === null) return Err(new ProviderPictureUnavailableError('SESSION_UNKNOWN'));
    const provider = image.provider;
    const loaded = await loadAgent(this.agents, command.agentId);
    if (loaded.isErr()) return loaded;
    if (!loaded.unwrap().toSnapshot().identities.some((identity) => identity.provider === provider)) return Err(new ProviderPictureUnavailableError('NOT_LINKED'));
    const found = await this.providers.findBySlug(provider);
    if (found.isNone() || !found.unwrap().isUsable() || !offersProviderPicture(found.unwrap().kind)) return Err(new ProviderPictureUnavailableError('UNTRUSTED_PROVIDER'));
    if (image.pictureUrl === null || !isHttpsUrl(image.pictureUrl)) return Err(new ProviderPictureUnavailableError('NO_PICTURE'));
    const fetched = await this.pictures.fetch(image.pictureUrl, AVATAR_MAX_SOURCE_BYTES);
    if (fetched.isErr()) return fetched;
    const bytes = fetched.unwrap();
    if (bytes.length > AVATAR_MAX_SOURCE_BYTES) return Err(new AvatarTooLargeError()); // the fetcher's own cap, checked again
    return Ok({ bytes, origin: { kind: 'PROVIDER', provider } });
  }

  private async store(command: ChangeOwnAvatarCommand, origin: AvatarSource, normalized: NormalizedAvatar): Promise<Result<{ readonly avatarVersion: number }, ChangeOwnAvatarError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const written: NewAvatarKey[] = []; // every attempt's key: the driver may re-run the work after a transient error, and each attempt has its own storage id
    let committed: AgentAvatarKey | undefined;
    let replaced: AgentAvatarKey | undefined;
    // A key no committed agent names (a failed attempt, a rolled-back put) goes to the sweep, never deleted here: only the sweep can tell it from a version a
    // concurrent change committed since (R4-orphan-avatar-on-uow-retry, R3-unproved-save-failure-cleanup).
    const leaveUnnamed = async (kept: AgentAvatarKey | undefined): Promise<void> => {
      for (const key of written) if (key !== kept) await this.bytes.leaveForSweep(key);
    };
    let outcome: Result<{ readonly avatarVersion: number }, ChangeOwnAvatarError>;
    try {
      outcome = await this.unitOfWork.run(async (): Promise<Result<{ readonly avatarVersion: number }, ChangeOwnAvatarError>> => {
        const loaded = await loadAgent(this.agents, command.agentId);
        if (loaded.isErr()) return loaded;
        const agent = loaded.unwrap();
        const previous = agent.toSnapshot().avatar;
        const avatar = agent.changeAvatar(origin, ctx).unwrap(); // Result<_, never>
        // Saved BEFORE the bytes are put: inside the transaction the save holds the agent's document until the commit, so a concurrent change of the same agent
        // conflicts here, before writing anything, and is re-run on the committed version. Two changes therefore never put the same key (R3-avatar-key-collision),
        // and the commit, after the put, still never names missing bytes.
        const saved = await this.agents.save(agent);
        if (saved.isErr()) return saved;
        const key = newAvatarKeyOf(ctx.tenantId, agent.id, avatar);
        written.push(key);
        await this.avatars.put(key, normalized); // a fault throws: the transaction rolls back
        committed = key;
        replaced = previous === null ? undefined : avatarKeyOf(ctx.tenantId, agent.id, previous);
        return Ok({ avatarVersion: avatar.version });
      });
    } catch (fault) {
      await leaveUnnamed(undefined);
      throw fault;
    }
    await leaveUnnamed(outcome.isOk() ? committed : undefined);
    if (outcome.isOk() && replaced !== undefined) await this.bytes.discard(replaced);
    return outcome;
  }
}
