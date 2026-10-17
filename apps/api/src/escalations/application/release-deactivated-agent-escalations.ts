import type { AppLogger } from '../../shared/application/app-logger.js';
import type { DeactivatedAgentWorkCommand, DeactivatedAgentWorkRunner, DeactivatedAgentWorkTypes } from '../../shared/application/deactivated-agent-work.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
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

export interface ReleaseDeactivatedAgentEscalationsDeps {
  readonly escalations: EscalationRepository;
  /** Asked of identity: the role the agent holds in an escalation's product now. A deactivated agent holds none; one reactivated before the work ran holds theirs. */
  readonly agents: EscalationAgentAccess;
  /** The level clocks (ADR-0058 §6), brought in line in the unit of work of each release, as every change of an escalation does. */
  readonly keeper: EscalationSlaKeeper;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  /** How many escalations are read at a time; 100 by default. */
  readonly pageSize?: number;
  /** How many pages one run reads before it hands over to the next run of the task; 20 by default. */
  readonly maxPages?: number;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
/** Attempts per escalation when another write of it wins in between (somebody acted on it): each attempt loads it again. */
const MAX_ATTEMPTS = 3;
const REASON = 'agent-deactivated';

/**
 * ADR-0065 §2: after `identity.agent-deactivated`, every escalation whose CURRENT leg the agent took and that is still being worked goes back to the queue of
 * its team, untaken (`Escalation.release`, `escalations.escalation-released`), as the system (reason `agent-deactivated`) and caused by the deactivation event.
 * Run by the scheduler task `escalations.release-deactivated-agent`. The team gets no notice (product decision of 2026-10-17); the ticket does not move.
 *
 * Each escalation is its own unit of work; one that another write changed in between is loaded again. It decides from the CURRENT state: an escalation someone
 * else holds now (a leg of theirs before a redirect) is passed by, and so is one of a product where the agent holds a role again (reactivated before this ran).
 * Before releasing, the clocks are brought in line, so the time to take is met at the take and stays met once the taker is gone.
 */
export class ReleaseDeactivatedAgentEscalations implements DeactivatedAgentWorkRunner {
  constructor(private readonly deps: ReleaseDeactivatedAgentEscalationsDeps) {}

  /** `complete` is false when it stopped at its page budget with escalations still to read: the task runs again. */
  async execute(command: DeactivatedAgentWorkCommand): Promise<{ released: number; complete: boolean }> {
    const pageSize = this.deps.pageSize ?? PAGE_SIZE;
    let released = 0;
    let after: string | undefined;
    for (let page = 0; page < (this.deps.maxPages ?? MAX_PAGES); page += 1) {
      const ids = await this.deps.escalations.findIdsTakenBy(command.agentId, pageSize, after);
      for (const id of ids) if (await this.releaseOne(command, id)) released += 1;
      if (ids.length < pageSize) return { released, complete: true };
      after = ids.at(-1);
    }
    const more = await this.deps.escalations.findIdsTakenBy(command.agentId, 1, after);
    if (more.length > 0) this.deps.logger.info('deactivated_agent_release_continues', { agentId: command.agentId, released });
    return { released, complete: more.length === 0 };
  }

  private async releaseOne(command: DeactivatedAgentWorkCommand, escalationId: string): Promise<boolean> {
    for (let attempt = 1; ; attempt += 1) {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: REASON }, correlationId: command.correlationId, causationId: command.causationId });
      const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<boolean, ConcurrencyError>> => {
        const found = await this.deps.escalations.findById(escalationId);
        if (found.isNone()) return Ok(false);
        const escalation = found.unwrap();
        // Decided before any side effect: a pass-by writes nothing (no clock, no notice task), as the unit of work commits it.
        if (escalation.takerId !== command.agentId || !escalation.isReleasable) return Ok(false); // the current leg is not theirs (any more), or closed since the read
        if ((await this.deps.agents.roleIn(command.agentId, escalation.productId)).isSome()) return Ok(false); // entitled to it again
        await this.deps.keeper.follow(escalation, ctx); // the time to take is met at the take before the taker goes
        const done = escalation.release(ctx);
        if (done.isErr()) throw done.unwrapErr(); // releasable as checked, by the system: a bug of ours (the throw rolls the unit of work back)
        await this.deps.keeper.follow(escalation, ctx);
        const saved = await this.deps.escalations.save(escalation);
        return saved.isOk() ? Ok(true) : Err(saved.unwrapErr());
      });
      // A conflict past the last attempt is thrown: the scheduler runs the task again, and what is done stays done.
      if (outcome.isOk()) return outcome.unwrap();
      if (attempt >= MAX_ATTEMPTS) throw outcome.unwrapErr();
    }
  }
}
