import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AgentAvatarKey } from '../../application/ports/agent-avatars.js';
import type { AvatarSize } from '../../domain/agent-avatar.js';

/**
 * The last segment of the name of one variant in a store: `<version>.<storage id>-<size>`, or `<version>-<size>` for an avatar stored before storage ids existed.
 * Ids only. A version that is not a positive integer, or a storage id that is not an id, never becomes a name (it would be a path of somebody's choosing).
 */
export function avatarObjectNameOf(key: AgentAvatarKey, size: AvatarSize): string {
  if (!Number.isSafeInteger(key.version) || key.version < 1) throw new TypeError('An avatar key is an agent id and a positive version');
  if (key.storageId === undefined) return `${key.version}-${size}`;
  const storageId = canonicalUuid(key.storageId);
  if (storageId === undefined) throw new TypeError('An avatar storage id is an id');
  return `${key.version}.${storageId}-${size}`;
}
