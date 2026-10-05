import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AgentNotFoundError } from '../domain/identity.errors.js';
import type { InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import type { AgentReader, AgentRow } from './ports/agent.reader.js';

export interface GetAgentQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly agentId: string;
}

export type GetAgentError = InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError;

/**
 * One agent, as a platform admin reads it (`AgentRow`). The policy runs first, so "not found" is no oracle for outsiders; the id is the caller's text, so any spelling
 * of a valid id finds the agent, a value that is not an id never reaches the store, and the error never repeats what was typed.
 */
export class GetAgent {
  constructor(
    private readonly reader: AgentReader,
    private readonly policy: AgentAdministrationPolicy,
  ) {}

  async execute(query: GetAgentQuery): Promise<Result<AgentRow, GetAgentError>> {
    const allowed = this.policy.check(query.actor, 'VIEW_AGENT', query.agentId);
    if (allowed.isErr()) return allowed;
    const id = canonicalUuid(query.agentId);
    const found = id === undefined ? undefined : await this.reader.findById(id);
    return found?.isSome() === true ? Ok(found.unwrap()) : Err(new AgentNotFoundError(id ?? 'unknown'));
  }
}
