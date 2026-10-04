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
   * Serializes every transaction that decides on the size of the platform admin set (ADR-0026, ADR-0017). Call it
   * inside the unit of work BEFORE counting: two concurrent transactions then write the same document, one fails
   * with a transient write conflict, is re-run by the driver and sees the other's outcome. Snapshot isolation
   * alone cannot (write skew: each one reads two admins and changes a different one).
   */
  lockPlatformAdminSet(): Promise<void>;
  /**
   * Aggregate + outbox rows, one transaction. An identity (provider + subject) belongs to one agent only:
   * the repository enforces it with a unique index and answers `Err(IdentityAlreadyLinkedError)`.
   */
  save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>>;
}
