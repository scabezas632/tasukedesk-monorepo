import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Agent } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { AgentNotFoundError } from '../domain/identity.errors.js';

/**
 * `Option` to `Result`: for the use cases, a missing agent is the expected failure "not found". The id is the caller's text (it arrives in a path): any spelling of
 * a valid id finds the agent, and a value that is not an id never reaches the store, whose BSON UUIDs would throw on it (a 500 for a typing mistake). The error
 * never repeats what was typed, which can be anything (an address, a name).
 */
export async function loadAgent(agents: AgentRepository, agentId: string): Promise<Result<Agent, AgentNotFoundError>> {
  const id = canonicalUuid(agentId);
  const found = id === undefined ? undefined : await agents.findById(id);
  return found?.isSome() === true ? Ok(found.unwrap()) : Err(new AgentNotFoundError(id ?? 'unknown'));
}
