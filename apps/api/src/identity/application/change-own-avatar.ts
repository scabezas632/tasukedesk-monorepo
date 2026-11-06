import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AVATAR_MAX_SOURCE_BYTES, AVATAR_MAX_UPLOAD_BYTES, avatarImageTypeOf, offersProviderPicture } from '../domain/agent-avatar.js';
import type { AgentAvatar, AvatarSource } from '../domain/agent-avatar.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { AvatarTooLargeError, ProviderPictureUnavailableError, UnsupportedAvatarTypeError } from '../domain/agent-profile.errors.js';
import type { InvalidAvatarImageError, SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError } from '../domain/identity.errors.js';
import { discardAvatarBytes } from './agent-avatar-bytes.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';
import type { AgentAvatarKey, AgentAvatarStore, AvatarImageNormalizer, NormalizedAvatar, ProviderPictureFetcher } from './ports/agent-avatars.js';

/** The image: the bytes the browser already cropped (§2.1), or the picture claim of the session's provider (§2.7), which the caller read at sign-in. */
export type NewAvatarImage =
  | { readonly kind: 'UPLOAD'; readonly bytes: Uint8Array }
  | { readonly kind: 'PROVIDER'; readonly provider: string; readonly pictureUrl: string | null };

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
 * (square WebP 256 and 64, no metadata). The bytes are stored under the new version BEFORE the agent is saved, so a saved agent never names missing bytes; the
 * version it replaces is deleted afterwards (§9.3).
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
    private readonly logger: AppLogger,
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
    if (image.kind === 'UPLOAD') return image.bytes.length > AVATAR_MAX_UPLOAD_BYTES ? Err(new AvatarTooLargeError()) : Ok({ bytes: image.bytes, origin: { kind: 'UPLOAD' } });
    const loaded = await loadAgent(this.agents, command.agentId);
    if (loaded.isErr()) return loaded;
    if (!loaded.unwrap().toSnapshot().identities.some((identity) => identity.provider === image.provider)) return Err(new ProviderPictureUnavailableError('NOT_LINKED'));
    const provider = await this.providers.findBySlug(image.provider);
    if (provider.isNone() || !provider.unwrap().isUsable() || !offersProviderPicture(provider.unwrap().kind)) return Err(new ProviderPictureUnavailableError('UNTRUSTED_PROVIDER'));
    if (image.pictureUrl === null || !isHttpsUrl(image.pictureUrl)) return Err(new ProviderPictureUnavailableError('NO_PICTURE'));
    const fetched = await this.pictures.fetch(image.pictureUrl, AVATAR_MAX_SOURCE_BYTES);
    if (fetched.isErr()) return fetched;
    const bytes = fetched.unwrap();
    if (bytes.length > AVATAR_MAX_SOURCE_BYTES) return Err(new AvatarTooLargeError()); // the fetcher's own cap, checked again
    return Ok({ bytes, origin: { kind: 'PROVIDER', provider: image.provider } });
  }

  private async store(command: ChangeOwnAvatarCommand, origin: AvatarSource, normalized: NormalizedAvatar): Promise<Result<{ readonly avatarVersion: number }, ChangeOwnAvatarError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const keyOf = (agentId: string, avatar: AgentAvatar): AgentAvatarKey => ({ tenantId: ctx.tenantId, agentId, version: avatar.version });
    let written: AgentAvatarKey | undefined;
    let replaced: AgentAvatarKey | undefined;
    const result = await this.unitOfWork.run(async (): Promise<Result<{ readonly avatarVersion: number }, ChangeOwnAvatarError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const previous = agent.toSnapshot().avatar;
      const avatar = agent.changeAvatar(origin, ctx).unwrap(); // Result<_, never>
      written = keyOf(agent.id, avatar);
      await this.avatars.put(written, normalized); // a re-run of the unit of work writes the same key again
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      replaced = previous === null ? undefined : keyOf(agent.id, previous);
      return Ok({ avatarVersion: avatar.version });
    });
    if (result.isErr()) {
      if (written !== undefined) await discardAvatarBytes(this.avatars, this.logger, written); // nobody names these bytes
      return result;
    }
    if (replaced !== undefined) await discardAvatarBytes(this.avatars, this.logger, replaced);
    return result;
  }
}
