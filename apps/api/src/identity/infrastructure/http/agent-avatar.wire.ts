import type { AgentAvatar as WireAgentAvatar } from '@tasuke/contracts';
import type { AgentAvatar } from '../../domain/agent-avatar.js';

/**
 * ADR-0102 §8: the avatar of an agent on the wire, its URLs carrying the version (the storage id never leaves the API). An avatar answers an avatar and only
 * `null` answers `null`, so a route that just stored one needs no cast to answer it.
 */
export function avatarWireOf(agentId: string, avatar: AgentAvatar): WireAgentAvatar;
export function avatarWireOf(agentId: string, avatar: AgentAvatar | null): WireAgentAvatar | null;
export function avatarWireOf(agentId: string, avatar: AgentAvatar | null): WireAgentAvatar | null {
  if (avatar === null) return null;
  return {
    version: avatar.version,
    url64: `/v1/agents/${agentId}/avatar?size=64&v=${avatar.version}`,
    url256: `/v1/agents/${agentId}/avatar?size=256&v=${avatar.version}`,
  };
}
