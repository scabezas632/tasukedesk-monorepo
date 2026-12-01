import type { AppLogger } from '../../shared/application/app-logger.js';
import { walkDeactivatedAgentWork } from '../../shared/application/deactivated-agent-work.js';
import type { DeactivatedAgentWalkDeps, DeactivatedAgentWorkCommand, DeactivatedAgentWorkRunner, DeactivatedAgentWorkTypes } from '../../shared/application/deactivated-agent-work.js';
import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import type { EscalationSlaKeeper } from './escalation-sla-keeper.js';
import type { EscalationAgentAccess } from './ports/escalation-agent-access.js';

/** ADR-0065 §3: the scheduler task (and its follow-up) that releases what a deactivated agent took, one per agent at a time. */
export const RELEASE_DEACTIVATED_AGENT_TASKS: DeactivatedAgentWorkTypes = Object.freeze({
  task: 'escalations.release-deactivated-agent',
  followUp: 'escalations.release-deactivated-agent-follow-up',
});

export interface ReleaseDeactivatedAgentEscalationsDeps extends DeactivatedAgentWalkDeps {
  readonly escalations: EscalationRepository;
  /** Asked of identity: the role the agent holds in an escalation's product now. A deactivated agent holds none; one reactivated before the work ran holds theirs. */
  readonly agents: EscalationAgentAccess;
  /** The level clocks (ADR-0058 §6), brought in line in the unit of work of each release, as every change of an escalation does. */
  readonly keeper: EscalationSlaKeeper;
  readonly logger: AppLogger;
}

/**
 * ADR-0065 §2, ADR-0130 §4: after `identity.agent-deactivated`, every open escalation whose CURRENT leg the agent holds (took it, or it is assigned to them while
 * `PENDING`) goes back to the queue of its team, untaken (`Escalation.release`, `escalations.escalation-released`), as the system (reason `agent-deactivated`) and caused by the deactivation event.
 * Run by the scheduler task `escalations.release-deactivated-agent`. The team gets no notice (product decision of 2026-10-17); the ticket does not move.
 *
 * Each escalation is its own unit of work; one that another write changed in between is loaded again. It decides from the CURRENT state: an escalation someone
 * else holds now (a leg of theirs before a redirect) is passed by, and so is one of a product where the agent holds at least AGENT again (reactivated before
 * this ran). Scoped to one product (ADR-0121 §4: the agent was downgraded to VIEWER there), only that product's escalations are examined.
 * Before releasing, the clocks are brought in line, so the time to take is met at the take and stays met once the taker is gone.
 */
export class ReleaseDeactivatedAgentEscalations implements DeactivatedAgentWorkRunner {
  constructor(private readonly deps: ReleaseDeactivatedAgentEscalationsDeps) {}

  /** `complete` is false when it stopped at its page budget with escalations still to read: the task runs again. */
  async execute(command: DeactivatedAgentWorkCommand): Promise<{ released: number; complete: boolean }> {
    const { done: released, complete } = await walkDeactivatedAgentWork(this.deps, command, {
      page: (limit, after: string | undefined) => this.deps.escalations.findIdsTakenBy(command.agentId, limit, after),
      step: (id, ctx) => this.releaseOne(command, id, ctx),
    });
    if (!complete) this.deps.logger.info('deactivated_agent_release_continues', { agentId: command.agentId, released });
    return { released, complete };
  }

  private async releaseOne(command: DeactivatedAgentWorkCommand, escalationId: string, ctx: DomainContext): Promise<Result<boolean, ConcurrencyError>> {
    const found = await this.deps.escalations.findById(escalationId);
    if (found.isNone()) return Ok(false);
    const escalation = found.unwrap();
    // Decided before any side effect: a pass-by writes nothing (no clock, no notice task), as the unit of work commits it.
    if (escalation.holderId !== command.agentId || !escalation.isReleasable) return Ok(false); // the current leg is not theirs (any more), or closed since the read
    if (command.productId !== undefined && escalation.productId !== command.productId) return Ok(false); // scoped to another product (a downgrade there)
    // Entitled to it again: at least AGENT in the escalation's product (ADR-0121 §4, a VIEWER never works an escalation).
    if ((await this.deps.agents.roleIn(command.agentId, escalation.productId)).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false)) return Ok(false);
    await this.deps.keeper.follow(escalation, ctx); // the time to take is met at the take before the taker goes
    const done = escalation.release(ctx);
    if (done.isErr()) throw done.unwrapErr(); // releasable as checked, by the system: a bug of ours (the throw rolls the unit of work back)
    await this.deps.keeper.follow(escalation, ctx);
    const saved = await this.deps.escalations.save(escalation);
    return saved.isOk() ? Ok(true) : Err(saved.unwrapErr());
  }
}
