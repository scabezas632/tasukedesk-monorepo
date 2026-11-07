import type { AgentAvatar } from '@tasuke/sdk';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The two sizes the API keeps of an image (ADR-0102 §2.3): 64 px for the marks of a list, 256 px for the profile. */
export type AvatarSize = 64 | 256;

/**
 * Where the panel reads an agent's image: the BFF's own route, never the API's address in `url64`/`url256` (the browser never talks to the API, ADR-0102 §2.5). The
 * address names the version, so a new image is a new address and the old one may stay cached. `undefined` when the agent has no image, or when the id or the version
 * is not one (nothing is built from it).
 */
export function avatarSrc(agentId: string, avatar: AgentAvatar | null | undefined, size: AvatarSize): string | undefined {
  if (avatar == null || !UUID.test(agentId) || !Number.isSafeInteger(avatar.version) || avatar.version <= 0) return undefined;
  return `/api/agents/${agentId}/avatar?size=${String(size)}&v=${String(avatar.version)}`;
}

/** The image of someone the panel knows by their record (`ProductAgent`, `Agent`, `AgentMe`), at the size of a list. */
export const listAvatarOf = (agent: { readonly id: string; readonly avatar?: AgentAvatar | null }): string | undefined => avatarSrc(agent.id, agent.avatar, 64);
