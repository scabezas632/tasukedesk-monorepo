import type { AppLogger } from '../../shared/application/app-logger.js';
import type { AgentAvatarKey, AgentAvatarStore } from './ports/agent-avatars.js';

/**
 * ADR-0102 §9.3: the bytes of a version the agent no longer holds are deleted in the same operation, after the agent was saved. Best effort: the save already
 * committed, so a store that fails here must not fail the request. The version stays orphaned for the scheduled sweep (T5 of the ADR's tasks) and the log names
 * ids only (never a name or an e-mail).
 */
export async function discardAvatarBytes(store: AgentAvatarStore, logger: AppLogger, key: AgentAvatarKey): Promise<void> {
  try {
    await store.delete(key);
  } catch {
    logger.warn('agent_avatar_delete_failed', { agentId: key.agentId, avatarVersion: key.version });
  }
}
