import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { ProviderKind } from './agent-identity-provider.js';

/**
 * The agent's own image (ADR-0102 §2). The aggregate keeps its version only: the bytes live in `AgentAvatarStore`, keyed by tenant, agent and version, and the URL that
 * serves them carries the version, so a version is never used twice for one agent (a cached image would come back).
 */
export interface AgentAvatar {
  readonly version: number;
  /**
   * Names the bytes of this one attempt in the store, next to the version (R3-sweep-version-reuse-race): a unit of work that rolled back leaves its version
   * unused, so the next change takes the same version again; only this id tells the committed bytes from the rolled-back ones the sweep deletes. Never in a
   * URL, an event or the audit. Absent only on avatars stored before it existed, whose bytes are keyed by the version alone.
   */
  readonly storageId?: string;
}

/** Where a new image came from: a file the agent uploaded, or the picture of a trusted provider it holds an identity at (§2.7). */
export type AvatarSource = { readonly kind: 'UPLOAD' } | { readonly kind: 'PROVIDER'; readonly provider: string };

/**
 * Why a TENANT_ADMIN removed the image of another agent (§2.10). A closed set, not free text: the reason goes into the event and the audit, which never hold text typed
 * by a person (golden rule 7). The ADR asks for "a reason"; the set is this implementation's choice.
 */
export const AvatarRemovalReason = { INAPPROPRIATE: 'INAPPROPRIATE', IMPERSONATION: 'IMPERSONATION', OTHER: 'OTHER' } as const;
export type AvatarRemovalReason = (typeof AvatarRemovalReason)[keyof typeof AvatarRemovalReason];
export const AVATAR_REMOVAL_REASONS: readonly AvatarRemovalReason[] = Object.freeze(Object.values(AvatarRemovalReason));
export const isAvatarRemovalReason = (value: unknown): value is AvatarRemovalReason => typeof value === 'string' && (AVATAR_REMOVAL_REASONS as readonly string[]).includes(value);

/** §2.2: one upload (already cropped by the browser) is at most 1 MB. */
export const AVATAR_MAX_UPLOAD_BYTES = 1024 * 1024;
/** §2.2, §2.7: the most a source image may weigh before the crop; also the cap of a provider picture download. */
export const AVATAR_MAX_SOURCE_BYTES = 5 * 1024 * 1024;
/** §2.2: the accepted dimensions, checked by the normalizer that decodes the image. */
export const AVATAR_MIN_DIMENSION = 128;
export const AVATAR_MAX_DIMENSION = 4096;
/** §2.3: the square WebP variants that are stored and served. The original is never kept. */
export const AVATAR_SIZES = [64, 256] as const;
export type AvatarSize = (typeof AVATAR_SIZES)[number];

export const AvatarImageType = { PNG: 'png', JPEG: 'jpeg', WEBP: 'webp' } as const;
export type AvatarImageType = (typeof AvatarImageType)[keyof typeof AvatarImageType];

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

/**
 * §2.2: the type of an image by its byte signature (as attachments do, ADR-0049 §3), never by a name or a declared media type. PNG, JPEG and WebP only: everything else
 * (SVG, GIF, HEIC, ...) is `None`. A first, cheap refusal: the normalizer still decodes the whole image.
 */
export function avatarImageTypeOf(bytes: Uint8Array): Option<AvatarImageType> {
  if (startsWith(bytes, PNG)) return Some(AvatarImageType.PNG);
  if (startsWith(bytes, JPEG)) return Some(AvatarImageType.JPEG);
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return Some(AvatarImageType.WEBP);
  return None;
}

/** §2.7: the kinds whose `picture` claim may become the agent's image. Google personal accounts are not trusted (ADR-0047), nor is the bridge (it carries no picture). */
export function offersProviderPicture(kind: ProviderKind): boolean {
  switch (kind) {
    case ProviderKind.GOOGLE_WORKSPACE:
    case ProviderKind.OIDC:
      return true;
    case ProviderKind.BRIDGE:
    case ProviderKind.GOOGLE:
      return false;
  }
}

/** §3.2, §3.3: the kinds whose `name` claim is the agent's display name, synced at every sign-in. A GOOGLE (personal) identity never manages the name. */
export function managesDisplayName(kind: ProviderKind): boolean {
  switch (kind) {
    case ProviderKind.GOOGLE_WORKSPACE:
    case ProviderKind.OIDC:
    case ProviderKind.BRIDGE:
      return true;
    case ProviderKind.GOOGLE:
      return false;
  }
}
