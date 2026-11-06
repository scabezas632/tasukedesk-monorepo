import type { AgentAvatarKey, AgentAvatarStore, AvatarImageNormalizer, NormalizedAvatar, ProviderPictureFetcher } from '../../src/identity/application/ports/agent-avatars.js';
import type { AvatarSize } from '../../src/identity/domain/agent-avatar.js';
import { InvalidAvatarImageError, ProviderPictureUnavailableError } from '../../src/identity/domain/agent-profile.errors.js';
import type { AvatarTooLargeError, UnsupportedAvatarTypeError } from '../../src/identity/domain/agent-profile.errors.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';

const keyOf = (key: AgentAvatarKey): string => `${key.tenantId}/${key.agentId}/${key.version}`;

/** The agents' images in memory, keyed like the real stores. `failDeletes` makes `delete` throw, as a store that is down would. */
export class InMemoryAgentAvatarStore implements AgentAvatarStore {
  private readonly rows = new Map<string, NormalizedAvatar>();
  failDeletes = false;

  put(key: AgentAvatarKey, avatar: NormalizedAvatar): Promise<void> {
    this.rows.set(keyOf(key), avatar);
    return Promise.resolve();
  }

  open(key: AgentAvatarKey, size: AvatarSize): Promise<Option<Uint8Array>> {
    const row = this.rows.get(keyOf(key));
    return Promise.resolve(row === undefined ? None : Some(size === 64 ? row.webp64 : row.webp256));
  }

  delete(key: AgentAvatarKey): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('avatar store unavailable'));
    this.rows.delete(keyOf(key));
    return Promise.resolve();
  }

  /** The keys stored, `tenant/agent/version`, sorted. */
  keys(): string[] {
    return [...this.rows.keys()].sort();
  }
}

/** Stands for the imaging adapter: "normalizes" to tagged copies, and refuses an image whose first byte is 0x00 (as an undecodable file), or what `refuseWith` says. */
export class FakeAvatarImageNormalizer implements AvatarImageNormalizer {
  refuseWith: AvatarTooLargeError | UnsupportedAvatarTypeError | InvalidAvatarImageError | undefined;
  readonly seen: Uint8Array[] = [];

  normalize(bytes: Uint8Array): Promise<Result<NormalizedAvatar, AvatarTooLargeError | UnsupportedAvatarTypeError | InvalidAvatarImageError>> {
    this.seen.push(bytes);
    if (this.refuseWith !== undefined) return Promise.resolve(Err(this.refuseWith));
    if (bytes.length === 0 || bytes[bytes.length - 1] === 0x00) return Promise.resolve(Err(new InvalidAvatarImageError()));
    return Promise.resolve(Ok({ webp256: Uint8Array.of(0x52, 0x49, 0x46, 0x46, 2, 5, 6), webp64: Uint8Array.of(0x52, 0x49, 0x46, 0x46, 6, 4) }));
  }
}

/** Answers the bytes configured per URL; any other URL fails as a download would. Remembers what it was asked. */
export class FakeProviderPictureFetcher implements ProviderPictureFetcher {
  readonly pictures = new Map<string, Uint8Array>();
  readonly requests: Array<{ url: string; maxBytes: number }> = [];

  fetch(url: string, maxBytes: number): Promise<Result<Uint8Array, ProviderPictureUnavailableError>> {
    this.requests.push({ url, maxBytes });
    const bytes = this.pictures.get(url);
    return Promise.resolve(bytes === undefined ? Err(new ProviderPictureUnavailableError('FETCH_FAILED')) : Ok(bytes));
  }
}
