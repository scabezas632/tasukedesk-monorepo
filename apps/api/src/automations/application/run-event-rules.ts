import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { matchesConditions } from '../domain/automation-conditions.js';
import type { AutomationTicketFacts } from '../domain/automation-conditions.js';
import { AUTOMATION_TICKET_CHANGE_LIMIT } from '../domain/automation-rule-run.js';
import type { AutomationActionOutcome, AutomationActionRun, AutomationRuleRunLog, AutomationTicketTally } from '../domain/automation-rule-run.js';
import type { AutomationAction, AutomationEvent, AutomationRule } from '../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import type { AutomationActor, AutomationTicketChange, AutomationTicketGateway } from './ports/automation-ticket.gateway.js';

/** ADR-0085 §4: a ticket reached the limit of automatic changes; the panel flags it to review the rules. Ids only. */
export const AUTOMATION_TICKET_LIMIT_REACHED = 'automations.ticket-limit-reached';

/** The engine's own refusal of a field change or a note once the ticket reached the limit (§4). */
export const LIMIT_REACHED_CODE = 'AUTOMATION_CHANGE_LIMIT_REACHED';
/** An action this engine cannot run yet: logged as refused, never a fault. */
export const ACTION_UNAVAILABLE_CODE = 'AUTOMATION_ACTION_UNAVAILABLE';

/**
 * ADR-0085 §4, «sin encadenar»: the correlation every change of a rule is made with. Each event that change records carries it, and so does every event the
 * system records in the same unit of work (a use case copies its `DomainContext` for the moves it causes, such as the escalation sync or the SLA clocks), and
 * every handler that passes the correlation of the event it handles on. The event rules never run on an event that carries it (`isCausedByAutomation`).
 */
const AUTOMATION_CORRELATION_PREFIX = 'automation:';
export const automationCorrelationOf = (triggerEventId: string): string => `${AUTOMATION_CORRELATION_PREFIX}${triggerEventId}`;

/** Whether an event was caused by an automation: made by a rule's actor, or in the chain of a rule's change. */
export const isCausedByAutomation = (event: { readonly actor: { readonly type: string }; readonly correlationId: string }): boolean =>
  event.actor.type === 'AUTOMATION' || event.correlationId.startsWith(AUTOMATION_CORRELATION_PREFIX);

/** The actions that count toward the limit of a ticket (§4): changes of its fields and notes. Notices to the customer and to agents do not. */
const COUNTED: ReadonlySet<AutomationAction['type']> = new Set(['SET_ASSIGNEE', 'SET_PRIORITY', 'SET_TOPIC', 'SET_STATUS_CATEGORY', 'ADD_INTERNAL_NOTE']);

export interface RunEventRulesCommand {
  readonly tenantId: TenantId;
  readonly event: AutomationEvent;
  readonly ticketId: string;
  readonly productId: string;
  /** The id of the ticket's event: the key of each rule's run and the root of the automation's chain. */
  readonly triggerEventId: string;
}

export interface RunEventRulesDeps {
  readonly rules: AutomationRuleRepository;
  readonly orders: AutomationRuleOrderRepository;
  readonly tickets: AutomationTicketGateway;
  readonly runs: AutomationRuleRunLog;
  readonly tally: AutomationTicketTally;
  readonly events: EventRecorder;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
}

/** What one event's pass knows of the ticket while it goes down the list. */
interface Pass {
  facts: AutomationTicketFacts;
  /** Read again before the next rule: a rule changed something. */
  stale: boolean;
  changes: number;
}

/**
 * ADR-0085 §4: the rules by event of a ticket's product, run for one event of the ticket, called by the handler of the ticket's events (inside its inbox: the
 * whole pass commits once, with the inbox row). Every ENABLED rule of that event, in the order of the product's list, whose conditions hold on the ticket as it
 * is when the rule's turn comes: its actions run in order, each through ticketing with the rule's actor, and a rule that says «no seguir» ends the pass.
 *
 * What an action cannot do is logged in the rule's run and stops neither the other actions nor the other rules. After `AUTOMATION_TICKET_CHANGE_LIMIT` changes
 * of a ticket's fields and notes, the rules change nothing more of it: the ticket is flagged once (`AUTOMATION_TICKET_LIMIT_REACHED`), and the notices still run.
 */
export class RunEventRules {
  constructor(private readonly deps: RunEventRulesDeps) {}

  async execute(command: RunEventRulesCommand): Promise<void> {
    const rules = await this.rulesOf(command.productId, command.event);
    if (rules.length === 0) return;
    const facts = await this.deps.tickets.factsOf(command.ticketId);
    if (facts.isNone() || facts.unwrap().productId !== command.productId) return;
    const pass: Pass = { facts: facts.unwrap(), stale: false, changes: await this.deps.tally.changesOf(command.ticketId) };

    for (const rule of rules) {
      if (pass.stale) {
        const fresh = await this.deps.tickets.factsOf(command.ticketId);
        if (fresh.isNone()) return; // a rule took it out of its product's work (it cannot today): nothing more applies
        pass.facts = fresh.unwrap();
        pass.stale = false;
      }
      if (!matchesConditions(rule.conditions, pass.facts)) continue;
      await this.apply(rule, command, pass);
      if (rule.stopProcessing) return;
    }
  }

  /** The enabled rules of the product's list that run on this event, first to last. A rule the list does not hold yet is not run. */
  private async rulesOf(productId: string, event: AutomationEvent): Promise<AutomationRule[]> {
    const order = await this.deps.orders.findByProduct(productId);
    if (order.isNone()) return [];
    const byId = new Map((await this.deps.rules.listByProduct(productId)).map((rule) => [rule.id, rule]));
    return order
      .unwrap()
      .ruleIds.map((id) => byId.get(id))
      .filter((rule): rule is AutomationRule => rule !== undefined && rule.enabled && rule.trigger.type === 'EVENT' && rule.trigger.event === event);
  }

  private async apply(rule: AutomationRule, command: RunEventRulesCommand, pass: Pass): Promise<void> {
    const actor: AutomationActor = { type: 'AUTOMATION', tenantId: command.tenantId, productId: rule.productId, ruleId: rule.id };
    const ctx = this.deps.contexts.create({ actor, correlationId: automationCorrelationOf(command.triggerEventId), causationId: command.triggerEventId });
    const actions: AutomationActionRun[] = [];
    for (const action of rule.actions) {
      const counted = COUNTED.has(action.type);
      if (counted && pass.changes >= AUTOMATION_TICKET_CHANGE_LIMIT) {
        actions.push({ type: action.type, outcome: 'REFUSED', code: LIMIT_REACHED_CODE });
        continue;
      }
      const outcome = await this.run(action, actor, command, ctx.correlationId);
      actions.push({ type: action.type, ...outcome });
      if (outcome.outcome !== 'DONE') continue;
      pass.stale = true;
      if (counted) await this.count(rule, command, pass);
    }
    await this.deps.runs.record({ id: ctx.nextId(), ruleId: rule.id, productId: rule.productId, ticketId: command.ticketId, event: command.event, triggerEventId: command.triggerEventId, ranAt: ctx.now, actions });
  }

  private run(action: AutomationAction, actor: AutomationActor, command: RunEventRulesCommand, correlationId: string): Promise<AutomationActionOutcome> {
    const change = changeOf(action);
    if (change === undefined) return Promise.resolve({ outcome: 'REFUSED', code: ACTION_UNAVAILABLE_CODE });
    return this.deps.tickets.change({ actor, ticketId: command.ticketId, change, correlationId });
  }

  /** One more automatic change of the ticket; the one that reaches the limit flags it, once. */
  private async count(rule: AutomationRule, command: RunEventRulesCommand, pass: Pass): Promise<void> {
    const ctx = this.deps.contexts.create({ actor: { type: 'AUTOMATION', tenantId: command.tenantId, productId: rule.productId, ruleId: rule.id }, correlationId: automationCorrelationOf(command.triggerEventId), causationId: command.triggerEventId });
    pass.changes = await this.deps.tally.add(command.ticketId, rule.productId, ctx.now);
    if (pass.changes !== AUTOMATION_TICKET_CHANGE_LIMIT) return;
    const payload = { ticketId: command.ticketId, productId: rule.productId, ruleId: rule.id };
    await this.deps.events.record([eventOf(AUTOMATION_TICKET_LIMIT_REACHED, { type: 'Ticket', id: command.ticketId, productId: rule.productId }, payload, ctx)]);
    this.deps.logger.warn('automation_ticket_limit_reached', payload);
  }
}

/** The ticket change of a field action; `undefined` for the actions that are not one. */
function changeOf(action: AutomationAction): AutomationTicketChange | undefined {
  switch (action.type) {
    case 'SET_ASSIGNEE':
    case 'SET_PRIORITY':
    case 'SET_TOPIC':
    case 'SET_STATUS_CATEGORY':
      return action;
    default:
      return undefined;
  }
}
