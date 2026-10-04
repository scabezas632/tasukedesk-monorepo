import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Agent } from './agent.js';
import type { IdentityAlreadyLinkedError } from './identity.errors.js';

export interface AgentRepository {
  findById(id: string): Promise<Option<Agent>>;
  /** Whether any agent, active or not, carries the platform admin mark (the deployment bootstrap asks). */
  hasPlatformAdmin(): Promise<boolean>;
  /**
   * Aggregate + outbox rows, one transaction. An identity (provider + subject) belongs to one agent only:
   * the repository enforces it with a unique index and answers `Err(IdentityAlreadyLinkedError)`.
   */
  save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>>;
}
