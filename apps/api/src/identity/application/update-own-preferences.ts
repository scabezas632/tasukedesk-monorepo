import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentPreferencesPatch, PreferenceKey } from '../domain/agent-preferences.js';
import type { InvalidAgentPreferencesError, SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError } from '../domain/identity.errors.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';

export interface UpdateOwnPreferencesCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  /** A partial update (PATCH): only the keys given change. */
  readonly preferences: AgentPreferencesPatch;
  readonly correlationId?: string;
}

export type UpdateOwnPreferencesError = SelfOnlyOperationError | AgentNotFoundError | InvalidAgentPreferencesError | ConcurrencyError | IdentityAlreadyLinkedError;

/** ADR-0102 §5, §6: the agent's own preferences, merged and validated by the aggregate. An update that changes nothing writes nothing. */
export class UpdateOwnPreferences {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: UpdateOwnPreferencesCommand): Promise<Result<{ readonly changed: PreferenceKey[] }, UpdateOwnPreferencesError>> {
    const allowed = this.policy.ownProfile(command.actor, command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ readonly changed: PreferenceKey[] }, UpdateOwnPreferencesError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const before = agent.toSnapshot().preferences;
      const updated = agent.updatePreferences(command.preferences, ctx);
      if (updated.isErr()) return updated;
      const after = agent.toSnapshot().preferences;
      if (after === before) return Ok({ changed: [] });
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      const changed = (Object.keys(after) as PreferenceKey[]).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key]));
      return Ok({ changed });
    });
  }
}
