import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Agent } from './agent.js';
import type { IdentityAlreadyLinkedError } from './identity.errors.js';

export interface AgentRepository {
  findById(id: string): Promise<Option<Agent>>;
  /**
   * How many ACTIVE agents carry the platform admin mark. Read inside the unit of work that changes an admin
   * (the last one is protected, ADR-0026) and by the deployment bootstrap (none left: seed one, ADR-0017).
   */
  countActivePlatformAdmins(): Promise<number>;
  /**
   * Aggregate + outbox rows, one transaction. An identity (provider + subject) belongs to one agent only:
   * the repository enforces it with a unique index and answers `Err(IdentityAlreadyLinkedError)`.
   */
  save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>>;
}
