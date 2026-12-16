import { ProductNotFoundError } from '../../products/domain/product.errors.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import { trialPort } from '../../shared/application/trial-port.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { actualOf, holds, inTimeRuleScope, matchesConditions, timeRuleCutoffOf } from '../domain/automation-conditions.js';
import type { AutomationConditionActual, AutomationTicketFacts } from '../domain/automation-conditions.js';
import { AutomationTrialTicketNotFoundError } from '../domain/automation-rule.errors.js';
import type { InvalidAutomationRuleError } from '../domain/automation-rule.errors.js';
import { AutomationRule, isEscalatedToTeam, isInternalRequestOpened, isOriginTicketEnded } from '../domain/automation-rule.js';
import type { AutomationCondition, AutomationRuleDefinition, AutomationTrigger, OriginTicketState } from '../domain/automation-rule.js';
import type { AutomationActionRun, AutomationRuleRunLog, AutomationTicketTally } from '../domain/automation-rule-run.js';
import { authorize } from './automation-rule-administration.js';
import type { AutomationRuleAdministrationDeps } from './automation-rule-administration.js';
import { AutomationRuleExecutor } from './automation-rule-executor.js';
import type { AutomationAgentNotifier } from './ports/automation-agent.notifier.js';
import type { AutomationProductDirectory } from './ports/automation-product.directory.js';
import type { AutomationQuickReplyDirectory } from './ports/automation-quick-reply.directory.js';
import type { AutomationTicketGateway } from './ports/automation-ticket.gateway.js';
import type { AutomationTicketDirectory, AutomationTicketSummary } from './ports/automation-ticket.directory.js';
import type { AutomationTrialTickets } from './ports/automation-trial.js';

/** The parts of a rule a trial runs, saved or not: its name and whether it runs decide nothing here. */
export type AutomationRuleDraft = Pick<AutomationRuleDefinition, 'trigger' | 'conditions' | 'actions'>;

export interface TryAutomationRuleDeps extends Pick<AutomationRuleAdministrationDeps, 'policy'> {
  readonly products: Pick<AutomationProductDirectory, 'productExists'>;
  readonly tickets: AutomationTicketDirectory;
  readonly trials: AutomationTrialTickets;
  /** Says whether somebody would be told, and tells nobody. */
  readonly agents: AutomationAgentNotifier;
  readonly quickReplies: AutomationQuickReplyDirectory;
  readonly tally: Pick<AutomationTicketTally, 'changesOf'>;
  readonly contexts: DomainContextFactory;
}

export interface TryAutomationRuleCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  /** The number a person knows the ticket by (`IBU-1042`), in any case. */
  readonly ticketNumber: string;
  readonly rule: AutomationRuleDraft;
  /** ADR-0149 §4: for a rule by «Se deriva a un equipo», the team the tried escalation reached; ignored for any other trigger. */
  readonly escalationTeamId?: string;
  /** ADR-0151 §4: for a rule by «Se abre una solicitud interna», the product the tried request was opened to; ignored for any other trigger. */
  readonly internalRequestProductId?: string;
  /** ADR-0154 §6: for a rule by «Termina el ticket de origen», the state the tried origin ticket ended in; ignored for any other trigger. */
  readonly originState?: OriginTicketState;
}

export interface AutomationConditionTrial {
  readonly holds: boolean;
  /** The ticket's value, by id or code; absent when the ticket does not have it at all (a clock it does not measure, a custom field that is gone). */
  readonly actual?: AutomationConditionActual;
}

/** What a rule by time asks besides its conditions: the status it names, and the time the ticket has been in it. */
export interface AutomationTimeTrial {
  readonly inStatus: boolean;
  readonly longEnough: boolean;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly statusEnteredAt: Date;
}

export interface AutomationRuleTrial {
  readonly ticket: Pick<AutomationTicketSummary, 'id' | 'number' | 'subject'>;
  readonly applies: boolean;
  /** `null` for a rule by event, which is tried as if its event had just happened. */
  readonly time: AutomationTimeTrial | null;
  /** In the rule's order. */
  readonly conditions: { readonly all: readonly AutomationConditionTrial[]; readonly any: readonly AutomationConditionTrial[] };
  /** What each action would do, in the rule's order; none when the rule does not apply. */
  readonly actions: readonly AutomationActionRun[];
  /** ADR-0154 §6: why the rule would not run at all, when it is not about a condition: the trigger never runs on this ticket. Absent otherwise. */
  readonly reason?: 'TRIGGER_NEVER_RUNS_ON_TICKET';
}

export type TryAutomationRuleError = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidAutomationRuleError | AutomationTrialTicketNotFoundError;

const SILENT: AppLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

/**
 * ADR-0148 §4, «Probar con un ticket»: whether a rule, saved or not, applies to a ticket as it is now, which condition fails, and what each action would do. The
 * actions are run by the engine's own `AutomationRuleExecutor`, over ports that keep nothing (§5), so a trial repeats no rule of the domain and stores nothing:
 * no change, note, notice, run, count nor event. It looks at this rule alone: not at the others of the list, nor at whether it is on or already applied.
 *
 * The PRODUCT_ADMIN of the product, as for the rule itself, and a ticket of the product they read; any other one is not found.
 */
export class TryAutomationRule {
  constructor(private readonly deps: TryAutomationRuleDeps) {}

  async execute(command: TryAutomationRuleCommand): Promise<Result<AutomationRuleTrial, TryAutomationRuleError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = await authorize(this.deps, command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.deps.contexts.create({ actor: command.actor });
    const { trigger, conditions, actions } = command.rule;
    const created = AutomationRule.create({ productId, name: 'Trial', enabled: false, stopProcessing: false, trigger, conditions, actions }, ctx); // never saved
    if (created.isErr()) return created;
    const rule = created.unwrap();

    const named = await this.deps.tickets.readableByNumber(command.actor, command.ticketNumber);
    if (named.isNone() || named.unwrap().productId !== productId) return Err(new AutomationTrialTicketNotFoundError());
    const { id, number, subject } = named.unwrap();
    const snapshot = rule.toSnapshot();
    const notice = snapshot.actions.find((action) => action.type === 'SEND_CUSTOMER_NOTICE'); // a rule has one at most
    const tickets = this.deps.trials.open(notice === undefined ? {} : { noticeTemplate: notice.template });
    const found = await tickets.factsOf(id);
    if (found.isNone()) return Err(new AutomationTrialTicketNotFoundError()); // discarded: no rule looks at it
    // ADR-0149 §4: tried as if the ticket had just reached that team; without one, «Equipo de la derivación» never holds.
    const escalationTeamId = isEscalatedToTeam(rule.trigger) && command.escalationTeamId !== undefined ? canonicalUuid(command.escalationTeamId) : undefined;
    const asEscalated = escalationTeamId === undefined ? found.unwrap() : { ...found.unwrap(), escalationTeamId };
    // ADR-0151 §4: likewise, tried as if the ticket had just opened a request to that product; without one, «Producto de la solicitud» never holds.
    const internalRequestProductId = isInternalRequestOpened(rule.trigger) && command.internalRequestProductId !== undefined ? canonicalUuid(command.internalRequestProductId) : undefined;
    const asRequested = internalRequestProductId === undefined ? asEscalated : { ...asEscalated, internalRequestProductId };
    // ADR-0154 §6: likewise, tried as if its origin ticket had just ended in that state; without one, «Estado del ticket de origen» never holds, with IS or IS_NOT.
    const onOrigin = isOriginTicketEnded(rule.trigger);
    const facts = onOrigin && command.originState !== undefined ? { ...asRequested, originTicketState: command.originState } : asRequested;

    const time = timeTrialOf(rule.trigger, facts, ctx.now);
    // ADR-0154 §6: «Termina el ticket de origen» runs only on the dependent ticket of an internal request: on any other the trigger never runs, whatever its conditions say.
    const neverRuns = onOrigin && !(await this.deps.trials.isInternalRequest(id));
    const applies = !neverRuns && (time === null || (time.inStatus && time.longEnough)) && matchesConditions(snapshot.conditions, facts);
    const tried = (condition: AutomationCondition): AutomationConditionTrial => {
      const actual = actualOf(condition, facts);
      return { holds: holds(condition, facts), ...(actual === undefined ? {} : { actual }) };
    };
    return Ok({
      ticket: { id, number, subject },
      applies,
      time,
      conditions: { all: snapshot.conditions.all.map(tried), any: snapshot.conditions.any.map(tried) },
      actions: applies ? await this.run(rule, facts, tickets, { tenantId: ctx.actor.tenantId, triggerEventId: ctx.nextId() }) : [],
      ...(neverRuns ? { reason: 'TRIGGER_NEVER_RUNS_ON_TICKET' as const } : {}),
    });
  }

  /** The actions through the engine's executor: the run it would log is the answer, and the rest of what it writes is dropped. */
  private async run(rule: AutomationRule, facts: AutomationTicketFacts, tickets: AutomationTicketGateway, place: { readonly tenantId: ActorRef['tenantId']; readonly triggerEventId: string }): Promise<readonly AutomationActionRun[]> {
    let actions: readonly AutomationActionRun[] = [];
    let changes = 0;
    const executor = new AutomationRuleExecutor({
      tickets,
      quickReplies: this.deps.quickReplies,
      agents: this.deps.agents,
      contexts: this.deps.contexts,
      logger: SILENT,
      events: trialPort<EventRecorder>('EventRecorder', { record: () => Promise.resolve() }),
      runs: trialPort<AutomationRuleRunLog>('AutomationRuleRunLog', {
        record: (run) => {
          ({ actions } = run);
          return Promise.resolve();
        },
      }),
      tally: trialPort<AutomationTicketTally>('AutomationTicketTally', {
        changesOf: (ticketId) => this.deps.tally.changesOf(ticketId),
        add: async (ticketId) => {
          changes += 1;
          return (await this.deps.tally.changesOf(ticketId)) + changes;
        },
      }),
    });
    const event = rule.trigger.type === 'EVENT' ? rule.trigger.event : null;
    await executor.apply(rule, { ...place, ticketId: facts.ticketId, event }, await executor.passOf(facts));
    return actions;
  }
}

function timeTrialOf(trigger: AutomationTrigger, facts: AutomationTicketFacts, now: Date): AutomationTimeTrial | null {
  if (trigger.type !== 'TIME') return null;
  const { statusId, statusCategory, statusEnteredAt } = facts;
  return { inStatus: inTimeRuleScope(trigger, facts), longEnough: statusEnteredAt < timeRuleCutoffOf(trigger, now), statusId, statusCategory, statusEnteredAt };
}
