import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Agent } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { LastPlatformAdminError } from '../domain/identity.errors.js';

/**
 * ADR-0026: taking the mark from, or deactivating, the only ACTIVE platform admin is rejected. Call it inside the
 * unit of work, before changing `agent`, so the count and the write see the same data. An agent that is not an
 * active platform admin never reduces the count, so it is never restricted.
 */
export async function ensureNotLastPlatformAdmin(agents: AgentRepository, agent: Agent): Promise<Result<void, LastPlatformAdminError>> {
  const { active, platformAdmin } = agent.toSnapshot();
  if (!active || !platformAdmin) return Ok(undefined);
  return (await agents.countActivePlatformAdmins()) > 1 ? Ok(undefined) : Err(new LastPlatformAdminError());
}
