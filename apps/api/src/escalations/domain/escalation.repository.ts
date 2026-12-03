import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Escalation } from './escalation.js';

export interface EscalationRepository {
  /** Any spelling of a valid id finds the escalation; a value that is not an id is `None`. */
  findById(id: string): Promise<Option<Escalation>>;
  /**
   * Every escalation linked to the ticket, open or closed, oldest first: a ticket has a handful. Inside a unit of work it reads what that work wrote, which is
   * how a use case knows whether the escalation it just closed was the last open one of the ticket (ADR-0055 §5).
   */
  findByTicket(ticketId: string): Promise<Escalation[]>;
  /** Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of the same id. */
  save(escalation: Escalation): Promise<Result<void, ConcurrencyError>>;
  /**
   * ADR-0059 §3: the ids of the escalations of the product with a level clock RUNNING since before `before` (the clocks a change of the calendar at `before`
   * must rebase), in id order, at most `limit`, after the id `afterId` when given. A value that is not an id answers nothing.
   */
  findIdsWithLevelSlaRunningSince(productId: string, before: Date, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0058 §8: the ids of the OPEN escalations of the product with level clocks that do not follow its SLA switch yet (suspended while it is on, or not
   * suspended while it is off), in id order, at most `limit`, after the id `afterId` when given. A value that is not an id answers nothing.
   */
  findIdsWithLevelSlaSwitchPending(productId: string, enabled: boolean, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0136 §3: the ids of the OPEN escalations of the product whose CURRENT leg does not follow the take switch of its team yet, in id order, at most `limit`,
   * after the id `afterId` when given. `unmeasuredTeamIds` are the teams that do not measure the time to take now. Pending is exactly what
   * `Escalation.followTakeSwitch` would change: a current leg with a take clock nobody met or stopped that nobody took, whose team is in the set and whose take
   * is not suspended, or whose team is not in it and whose take is. An earlier leg never counts. A value that is not an id answers nothing.
   */
  findIdsWithTakeSwitchPending(productId: string, unmeasuredTeamIds: readonly string[], limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0065 §2, ADR-0130 §4: the ids of the escalations the agent held on ANY leg that are open: `PENDING` (assigned to them, untaken), `IN_PROGRESS` or
   * `AWAITING_INFORMATION` (what a deactivation releases; whether the agent holds the CURRENT leg is the use case's to check), in id order, at most `limit`, after the id `afterId` when given. A value that is not an id
   * answers nothing.
   */
  findIdsTakenBy(agentId: string, limit: number, afterId?: string): Promise<readonly string[]>;
}
