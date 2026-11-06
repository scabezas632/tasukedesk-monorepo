import type { Option, Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AgentAvatar, AvatarSize, NewAgentAvatar } from '../../domain/agent-avatar.js';
import type { AvatarTooLargeError, InvalidAvatarImageError, ProviderPictureUnavailableError, UnsupportedAvatarTypeError } from '../../domain/agent-profile.errors.js';

/**
 * Where one version of an agent's image is kept (ADR-0102 §2.4): the tenant, the agent, the version and the attempt that wrote it (`storageId`) name it, never a
 * person's data. Two keys are the same bytes only when all four match; a key without `storageId` is an avatar stored before it existed.
 */
export interface AgentAvatarKey {
  readonly tenantId: TenantId;
  readonly agentId: string;
  readonly version: number;
  readonly storageId?: string;
}

/** The key of bytes written now: always with the storage id of its attempt (R3-optional-storage-id-read-path-unproved), so no new write takes a version-only name. */
export interface NewAvatarKey extends AgentAvatarKey {
  readonly storageId: string;
}

/** The key a new avatar's bytes are written under. */
export const newAvatarKeyOf = (tenantId: TenantId, agentId: string, avatar: NewAgentAvatar): NewAvatarKey => ({ tenantId, agentId, version: avatar.version, storageId: avatar.storageId });

/** The key of the bytes an avatar of the agent names: every read and serve path builds it from the stored avatar, its storage id included. */
export const avatarKeyOf = (tenantId: TenantId, agentId: string, avatar: AgentAvatar): AgentAvatarKey => ({
  tenantId,
  agentId,
  version: avatar.version,
  ...(avatar.storageId === undefined ? {} : { storageId: avatar.storageId }),
});

/** Whether a key names the bytes of this avatar (the sweep keeps them). */
export const namesAvatar = (key: AgentAvatarKey, avatar: AgentAvatar | null | undefined): boolean =>
  avatar != null && avatar.version === key.version && avatar.storageId === key.storageId;

/** The normalized variants of one image (ADR-0102 §2.3): square WebP, metadata stripped. The original is never kept. */
export interface NormalizedAvatar {
  readonly webp256: Uint8Array;
  readonly webp64: Uint8Array;
}

/**
 * ADR-0102 §2.4: the store of agents' images, a space of its own (the `agent_avatars` bucket in GridFS, `<prefix>/<org>/avatars/` in S3), outside the attachments'
 * retention (ADR-0072). Real adapters are T3. A fault of the store throws (infrastructure); there is no expected failure to return.
 */
export interface AgentAvatarStore {
  /** Writes both variants of a version. Writing the same key again replaces it (a re-run unit of work puts the same bytes again). */
  put(key: NewAvatarKey, avatar: NormalizedAvatar): Promise<void>;
  /** One variant of a version; `None` when it is not stored (removed, or never written). */
  open(key: AgentAvatarKey, size: AvatarSize): Promise<Option<Uint8Array>>;
  /** Removes both variants of a version; removing what is not there is no error. */
  delete(key: AgentAvatarKey): Promise<void>;
}

/**
 * ADR-0102 §2.2, §2.3: decodes an image (with pixel limits against decompression bombs), checks its dimensions (128 to 4096 px), drops its metadata and encodes the two
 * square WebP variants. The real adapter (T3) is the only code that knows the imaging library.
 */
export interface AvatarImageNormalizer {
  normalize(bytes: Uint8Array): Promise<Result<NormalizedAvatar, AvatarTooLargeError | UnsupportedAvatarTypeError | InvalidAvatarImageError>>;
}

/**
 * ADR-0102 §2.7: downloads the picture a trusted provider named, once, with bounded time and size (`maxBytes`), from a public `https` address only. A failure of any
 * kind (timeout, refused address, too large, not an image answer) is `ProviderPictureUnavailableError('FETCH_FAILED')`: the URL is never in an error or a log.
 */
export interface ProviderPictureFetcher {
  fetch(url: string, maxBytes: number): Promise<Result<Uint8Array, ProviderPictureUnavailableError>>;
}

/**
 * ADR-0102 §9.3: the versions whose bytes may be left in `AgentAvatarStore` with no agent naming them (a delete that failed, a unit of work that wrote its bytes
 * and did not commit). The orphan sweep reads it instead of listing the store: an S3 role may not list its bucket (SP-10), and a list is the same for every
 * adapter this way. Rows carry ids and a date only. Called outside a unit of work, so a row outlives a transaction that rolled back.
 */
export interface AgentAvatarCleanups {
  /** Notes that the bytes of `key` may be orphaned since `at`. Noting a key again keeps the earliest date. */
  note(key: AgentAvatarKey, at: Date): Promise<void>;
  /** The keys of the current tenant noted before `before`, oldest first, at most `limit`. */
  due(before: Date, limit: number): Promise<AgentAvatarKey[]>;
  /** Drops the row of `key`: its bytes are gone, or they are an agent's current image. */
  forget(key: AgentAvatarKey): Promise<void>;
  /** When the oldest row of the current tenant was noted, if there is one. */
  oldest(): Promise<Option<Date>>;
}
