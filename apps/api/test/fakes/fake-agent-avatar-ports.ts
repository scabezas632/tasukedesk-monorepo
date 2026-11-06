import type { AgentAvatarCleanups, AgentAvatarKey, AgentAvatarStore, AvatarImageNormalizer, NormalizedAvatar, ProviderPictureFetcher } from '../../src/identity/application/ports/agent-avatars.js';
import type { AvatarSize } from '../../src/identity/domain/agent-avatar.js';
import { InvalidAvatarImageError, ProviderPictureUnavailableError } from '../../src/identity/domain/agent-profile.errors.js';
import type { AvatarTooLargeError, UnsupportedAvatarTypeError } from '../../src/identity/domain/agent-profile.errors.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';

/** Identifies the stored bytes: every member of the key, the storage id included. */
const keyOf = (key: AgentAvatarKey): string => `${key.tenantId}/${key.agentId}/${key.version}/${key.storageId ?? ''}`;
/** What `keys()` shows: `tenant/agent/version` (the storage id is random per attempt; tests that need it open the key). */
const shownOf = (key: AgentAvatarKey): string => `${key.tenantId}/${key.agentId}/${key.version}`;

/** The agents' images in memory, keyed like the real stores. `failDeletes` / `failPuts` make `delete` / `put` throw, as a store that is down would. */
export class InMemoryAgentAvatarStore implements AgentAvatarStore {
  private readonly rows = new Map<string, { key: AgentAvatarKey; avatar: NormalizedAvatar }>();
  failDeletes = false;
  failPuts = false;

  put(key: AgentAvatarKey, avatar: NormalizedAvatar): Promise<void> {
    if (this.failPuts) return Promise.reject(new Error('avatar store unavailable'));
    this.rows.set(keyOf(key), { key, avatar });
    return Promise.resolve();
  }

  open(key: AgentAvatarKey, size: AvatarSize): Promise<Option<Uint8Array>> {
    const row = this.rows.get(keyOf(key))?.avatar;
    return Promise.resolve(row === undefined ? None : Some(size === 64 ? row.webp64 : row.webp256));
  }

  delete(key: AgentAvatarKey): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('avatar store unavailable'));
    this.rows.delete(keyOf(key));
    return Promise.resolve();
  }

  /** The keys stored, `tenant/agent/version`, sorted. */
  keys(): string[] {
    return [...this.rows.values()].map((row) => shownOf(row.key)).sort();
  }
}

/** Stands for the imaging adapter: "normalizes" to fixed tagged copies, and refuses an empty image or one whose LAST byte is 0x00 (as an undecodable file), or what `refuseWith` says. */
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

/** The noted orphan candidates in memory, for one tenant. `failNotes` makes `note` throw, as a database that is down would. */
export class InMemoryAgentAvatarCleanups implements AgentAvatarCleanups {
  private readonly rows = new Map<string, { key: AgentAvatarKey; at: Date }>();
  failNotes = false;

  note(key: AgentAvatarKey, at: Date): Promise<void> {
    if (this.failNotes) return Promise.reject(new Error('database unavailable'));
    const existing = this.rows.get(keyOf(key));
    this.rows.set(keyOf(key), { key, at: existing !== undefined && existing.at < at ? existing.at : at });
    return Promise.resolve();
  }

  due(before: Date, limit: number): Promise<AgentAvatarKey[]> {
    return Promise.resolve([...this.rows.values()].filter((row) => row.at < before).sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, limit).map((row) => row.key));
  }

  forget(key: AgentAvatarKey): Promise<void> {
    this.rows.delete(keyOf(key));
    return Promise.resolve();
  }

  oldest(): Promise<Option<Date>> {
    const dates = [...this.rows.values()].map((row) => row.at.getTime());
    return Promise.resolve(dates.length === 0 ? None : Some(new Date(Math.min(...dates))));
  }

  /** The keys noted, `tenant/agent/version`, sorted. */
  keys(): string[] {
    return [...this.rows.values()].map((row) => shownOf(row.key)).sort();
  }
}
