import type { Option } from '../../../shared/kernel/result.js';
import type { AgentAvatarStore } from '../../application/ports/agent-avatars.js';

/** The store has no adapter for the configured `ATTACHMENT_STORE` yet. A fault, as an unreachable store is. */
export class AgentAvatarStoreUnavailableError extends Error {
  constructor() {
    super('No agent avatar store is available for the configured attachment store');
    this.name = 'AgentAvatarStoreUnavailableError';
  }
}

/**
 * Stands in for the GridFS adapter of `AgentAvatarStore` until it exists: every call fails as an unavailable store would. Nothing reaches it while no endpoint
 * writes an avatar (ADR-0102 §8 is not exposed yet): an agent without an image never touches the store.
 */
export class UnavailableAgentAvatarStore implements AgentAvatarStore {
  put(): Promise<void> {
    return Promise.reject(new AgentAvatarStoreUnavailableError());
  }

  open(): Promise<Option<Uint8Array>> {
    return Promise.reject(new AgentAvatarStoreUnavailableError());
  }

  delete(): Promise<void> {
    return Promise.reject(new AgentAvatarStoreUnavailableError());
  }
}
