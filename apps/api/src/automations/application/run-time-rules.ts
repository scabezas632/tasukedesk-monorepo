import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { matchesConditions, timeRuleCutoffOf, timeTriggerHolds } from '../domain/automation-conditions.js';
import type { AutomationTicketFacts } from '../domain/automation-conditions.js';
import type { AutomationRule, AutomationTimeTrigger } from '../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import type { AutomationTimeRuleApplications } from '../domain/automation-time-rule-application.js';
import { AutomationRuleExecutor } from './automation-rule-executor.js';
import type { AutomationRuleExecutorDeps } from './automation-rule-executor.js';
import { enabledRulesOf } from './enabled-rules.js';
import type { AutomationTimeCandidate } from './ports/automation-ticket.gateway.js';

/** The scheduler task of the hourly check of one product's rules by time (ADR-0085 §4). Its payload is the product. */
export const RUN_TIME_RULES_TASK = 'automations.run-time-rules';
/** ADR-0085 §4: «se revisan una vez por hora». */
export const TIME_RULES_INTERVAL_MS = 3_600_000;
/** ADR-0085 §4, decision of 2026-10-25: the tickets one rule applies to in one pass at most; the rest are taken in the next pass. */
export const TIME_RULE_TICKETS_PER_PASS = 200;
/** Tickets per page of the walk over the tickets a rule looks at. */
const PAGE = 200;

/**
 * The check of a product's rules by time, due at `runAt`: one per product at a time (dedupe key), so scheduling it again while one is pending or running
 * changes nothing. Scheduled when a rule of the product is created, edited or enabled; then it reschedules itself every hour while one is enabled.
 */
export const timeRulesTaskOf = (productId: string, runAt: Date): ScheduleTask => ({ type: RUN_TIME_RULES_TASK, payload: { productId }, runAt, dedupeKey: `${RUN_TIME_RULES_TASK}:${productId}` });

export interface RunTimeRulesCommand {
  readonly tenantId: TenantId;
  readonly productId: string;
}

/** When the check runs again: in an hour while the product has an enabled rule by time, `null` (the task ends) once it has none. */
export interface RunTimeRulesOutcome {
  readonly nextRunAt: Date | null;
}

export interface RunTimeRulesDeps extends AutomationRuleExecutorDeps {
  readonly rules: AutomationRuleRepository;
  readonly orders: AutomationRuleOrderRepository;
  /** One per application of a rule to a ticket: its changes, notes, notices, run and remembered application commit together, or none of them does. */
  readonly unitOfWork: UnitOfWork;
  /** «Sin repetirse» (§4): the tickets each rule by time applied to, during which stay in their status. */
  readonly applications: AutomationTimeRuleApplications;
  /** Tickets one rule applies to in a pass (`TIME_RULE_TICKETS_PER_PASS`; tests use small ones). */
  readonly perRule?: number;
  /** Tickets per page of the walk. */
  readonly page?: number;
}

type TimeRule = AutomationRule & { readonly trigger: AutomationTimeTrigger };
const isTimeRule = (rule: AutomationRule): rule is TimeRule => rule.trigger.type === 'TIME';

/**
 * ADR-0085 §1, §4: the hourly check of one product's rules by time. Every ENABLED rule by time, in the order of the product's list, walks the tickets of the
 * product in its work (not in triage, not discarded, not CLOSED; SOLVED ones are) in the status it names that entered it more than its threshold ago, oldest
 * first, and applies itself to each one whose conditions hold on the ticket as it is then, up to `TIME_RULE_TICKETS_PER_PASS` tickets: the next pass takes
 * the rest. A ticket a rule that says «no seguir» applied to is left alone by the later rules of the pass.
 *
 * Each application runs every action through the `AutomationRuleExecutor`, as a rule by event does (the same use cases, actor, chain, limit and run log), in
 * a unit of work of its own keyed by a new id, so a ticket another writer won is passed by (it is taken again next time) and the rest of the pass goes on.
 * The changes are made in the automation's chain, so no rule by event runs on them (§4, «sin encadenar»).
 *
 * «Sin repetirse» (§4): the application is remembered with the instant the ticket entered its status, in the same unit of work. A rule is not applied again
 * to a ticket remembered at the instant the ticket is still in, whatever its conditions say; a new stay in a status (any change of status, a reopening) is
 * not that instant, and a change of the ticket that makes the rule's condition stop holding forgets it (`RearmTimeRules`). Remembered tickets do not count
 * toward the cap of the pass, so they never hold back the others.
 */
export class RunTimeRules {
  private readonly executor: AutomationRuleExecutor;
  private readonly perRule: number;
  private readonly page: number;

  constructor(private readonly deps: RunTimeRulesDeps) {
    this.executor = new AutomationRuleExecutor(deps);
    this.perRule = deps.perRule ?? TIME_RULE_TICKETS_PER_PASS;
    this.page = deps.page ?? PAGE;
  }

  async execute(command: RunTimeRulesCommand): Promise<RunTimeRulesOutcome> {
    const rules = (await enabledRulesOf(this.deps, command.productId, isTimeRule)) as TimeRule[];
    if (rules.length === 0) return { nextRunAt: null };
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'automation-time-rules' } });
    const stopped = new Set<string>();
    for (const rule of rules) await this.applyRule(rule, command, ctx, stopped);
    return { nextRunAt: new Date(ctx.now.getTime() + TIME_RULES_INTERVAL_MS) };
  }

  /** One rule over the tickets it looks at, oldest in their status first, until it applied to its share of the pass or there are no more. */
  private async applyRule(rule: TimeRule, command: RunTimeRulesCommand, ctx: DomainContext, stopped: Set<string>): Promise<void> {
    const query = { productId: command.productId, enteredBefore: timeRuleCutoffOf(rule.trigger, ctx.now), status: rule.trigger.status };
    let applied = 0;
    let after: AutomationTimeCandidate | undefined;
    for (;;) {
      const page = await this.deps.tickets.ticketsInStatusBefore(query, this.page, after);
      const remembered = await this.deps.applications.appliedTo(rule.id, page.map((candidate) => candidate.ticketId));
      for (const candidate of page) {
        if (stopped.has(candidate.ticketId) || remembered.get(candidate.ticketId)?.getTime() === candidate.statusEnteredAt.getTime()) continue;
        const facts = await this.deps.tickets.factsOf(candidate.ticketId);
        // Read again: an earlier rule of this pass, or somebody since the page was read, may have changed it.
        if (facts.isNone() || !this.holds(rule, facts.unwrap(), command.productId, ctx.now)) continue;
        if (!(await this.applyTo(rule, facts.unwrap(), command, ctx))) continue;
        if (rule.stopProcessing) stopped.add(candidate.ticketId);
        applied += 1;
        if (applied >= this.perRule) return;
      }
      if (page.length < this.page) return;
      after = page.at(-1);
    }
  }

  private holds(rule: TimeRule, facts: AutomationTicketFacts, productId: string, now: Date): boolean {
    return facts.productId === productId && timeTriggerHolds(rule.trigger, facts, now) && matchesConditions(rule.conditions, facts);
  }

  /** One application in a unit of work of its own; false when another writer won the ticket meanwhile (nothing of it was written). */
  private async applyTo(rule: TimeRule, facts: AutomationTicketFacts, command: RunTimeRulesCommand, ctx: DomainContext): Promise<boolean> {
    const application = { tenantId: command.tenantId, ticketId: facts.ticketId, event: null, triggerEventId: ctx.nextId() };
    try {
      await this.deps.unitOfWork.run(async () => {
        await this.executor.apply(rule, application, await this.executor.passOf(facts));
        await this.deps.applications.remember({ id: ctx.nextId(), ruleId: rule.id, productId: rule.productId, ticketId: facts.ticketId, statusEnteredAt: facts.statusEnteredAt, appliedAt: ctx.now });
        return Ok(undefined);
      });
      return true;
    } catch (error) {
      if (!(error instanceof ConcurrencyError)) throw error;
      this.deps.logger.warn('automation_time_rule_conflict', { ruleId: rule.id, ticketId: facts.ticketId });
      return false;
    }
  }
}
