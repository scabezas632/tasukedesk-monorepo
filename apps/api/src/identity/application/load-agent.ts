import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Agent } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { AgentNotFoundError } from '../domain/identity.errors.js';

/** `Option` to `Result`: for the use cases, a missing agent is the expected failure "not found". */
export async function loadAgent(agents: AgentRepository, agentId: string): Promise<Result<Agent, AgentNotFoundError>> {
  const found = await agents.findById(agentId);
  return found.isSome() ? Ok(found.unwrap()) : Err(new AgentNotFoundError(agentId));
}
