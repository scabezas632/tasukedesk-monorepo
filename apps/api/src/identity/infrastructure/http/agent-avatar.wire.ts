import type { AgentAvatar as WireAgentAvatar } from '@tasuke/contracts';
import type { AgentAvatar } from '../../domain/agent-avatar.js';

/** ADR-0102 §8: the avatar of an agent on the wire, its URLs carrying the version (the storage id never leaves the API). */
export const avatarWireOf = (agentId: string, avatar: AgentAvatar | null): WireAgentAvatar | null =>
  avatar === null
    ? null
    : {
        version: avatar.version,
        url64: `/v1/agents/${agentId}/avatar?size=64&v=${avatar.version}`,
        url256: `/v1/agents/${agentId}/avatar?size=256&v=${avatar.version}`,
      };
