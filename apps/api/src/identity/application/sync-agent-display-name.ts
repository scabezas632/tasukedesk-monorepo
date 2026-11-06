import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { AgentNotFoundError, InvalidAgentDataError } from '../domain/identity.errors.js';
import { loadAgent } from './load-agent.js';

export interface SyncAgentDisplayNameCommand {
  /** The agent who signed in, as the actor of the rename: a sign-in renames only the agent who signs in. */
  readonly actor: Extract<ActorRef, { type: 'AGENT' }>;
  /** The slug of the trusted provider the sign-in came through: the origin the rename records. */
  readonly provider: string;
  /** The `name` claim as the provider sent it. Never logged, never in an event. */
  readonly name: string;
}

/** Why a name was not taken: a constant for the log, never the name. */
type SyncOutcome = 'EMPTY_CLAIM' | 'INVALID_CLAIM' | 'CONCURRENCY' | 'AGENT_NOT_FOUND' | 'ERROR';

/**
 * ADR-0102 §3.2-§3.4 (`SyncAgentDisplayName` of §7.1): a sign-in through a provider that manages the display name (Google Workspace, OIDC, the bridge; never a
 * personal Google account, which the caller does not even ask for) replaces the agent's name with the provider's when it differs, last sign-in wins. It is part
 * of the sign-in but can never fail it: an empty or invalid claim keeps the name, and a rename that cannot be saved is lost until the next sign-in. Either is
 * logged with a constant reason, the agent id and the provider slug, never the name. Runs after the session was saved, so a sign-in that did not happen
 * renames nobody.
 */
export class SyncAgentDisplayName {
  constructor(
    private readonly agents: AgentRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly logger: AppLogger,
  ) {}

  /** Never throws and never fails: the sign-in it belongs to was already answered. */
  async execute(command: SyncAgentDisplayNameCommand): Promise<void> {
    const { actor, provider } = command;
    if (command.name.trim() === '') return this.skipped('EMPTY_CLAIM', actor.agentId, provider);
    let outcome: Result<void, SyncOutcome>;
    try {
      outcome = await this.rename(command);
    } catch {
      outcome = Err('ERROR');
    }
    if (outcome.isErr()) {
      const reason = outcome.unwrapErr();
      if (reason === 'INVALID_CLAIM') this.skipped(reason, actor.agentId, provider);
      else this.logger.warn('agent_display_name_sync_failed', { reason, agentId: actor.agentId, provider });
    }
  }

  private rename(command: SyncAgentDisplayNameCommand): Promise<Result<void, SyncOutcome>> {
    const ctx = this.contexts.create({ actor: command.actor });
    return this.unitOfWork.run(async (): Promise<Result<void, SyncOutcome>> => {
      const loaded = await loadAgent(this.agents, command.actor.agentId);
      if (loaded.isErr()) return Err(loaded.unwrapErr() instanceof AgentNotFoundError ? 'AGENT_NOT_FOUND' : 'ERROR');
      const agent = loaded.unwrap();
      // The same name is no change: nothing is saved, so a sign-in does not bump the agent's version for nothing.
      if (agent.toSnapshot().displayName === command.name.trim()) return Ok(undefined);
      const renamed = agent.rename(command.name, { provider: command.provider }, ctx);
      if (renamed.isErr()) return Err(renamed.unwrapErr() instanceof InvalidAgentDataError ? 'INVALID_CLAIM' : 'ERROR');
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return Err(saved.unwrapErr() instanceof ConcurrencyError ? 'CONCURRENCY' : 'ERROR');
      return Ok(undefined);
    });
  }

  private skipped(reason: SyncOutcome, agentId: string, provider: string): void {
    this.logger.warn('agent_display_name_sync_skipped', { reason, agentId, provider });
  }
}
