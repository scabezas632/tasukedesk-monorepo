import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AutomationTicketFacts } from '../domain/automation-conditions.js';
import { AUTOMATION_TICKET_CHANGE_LIMIT } from '../domain/automation-rule-run.js';
import type { AutomationActionOutcome, AutomationActionRun, AutomationFieldChange, AutomationRuleRunLog, AutomationTicketTally } from '../domain/automation-rule-run.js';
import type { AutomationAction, AutomationEvent, AutomationRule } from '../domain/automation-rule.js';
import type { AutomationAgentNotifier } from './ports/automation-agent.notifier.js';
import type { AutomationQuickReplyDirectory } from './ports/automation-quick-reply.directory.js';
import type { AutomationActor, AutomationTicketChange, AutomationTicketGateway } from './ports/automation-ticket.gateway.js';

/** ADR-0085 §4: a ticket reached the limit of automatic changes; the panel flags it to review the rules. Ids only. */
export const AUTOMATION_TICKET_LIMIT_REACHED = 'automations.ticket-limit-reached';

/** The engine's own refusal of a field change or a note once the ticket reached the limit (§4). */
export const LIMIT_REACHED_CODE = 'AUTOMATION_CHANGE_LIMIT_REACHED';
/** The quick reply of a note is no longer an active PRODUCT reply of the product (archived since, ADR-0080): the note is not left. */
export const QUICK_REPLY_UNAVAILABLE_CODE = 'AUTOMATION_RULE_QUICK_REPLY_UNAVAILABLE';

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

/** One action of one rule on one event: the key that makes it count once, and its note once, whatever handles the event again. */
export const changeKeyOf = (triggerEventId: string, ruleId: string, actionIndex: number): string => `${triggerEventId}:${ruleId}:${actionIndex}`;

/** The actions that count toward the limit of a ticket (§4): changes of its fields, its tags (ADR-0091 §5) and notes. Notices to the customer and to agents do not. */
const COUNTED: ReadonlySet<AutomationAction['type']> = new Set(['SET_ASSIGNEE', 'SET_PRIORITY', 'SET_TOPIC', 'SET_STATUS_CATEGORY', 'SET_STATUS', 'ADD_TICKET_TAG', 'REMOVE_TICKET_TAG', 'ADD_INTERNAL_NOTE']);

/** The value of the ticket's field an action sets, by id or code (ADR-0148 §1); `undefined` for an action that sets none. A category moves the status. */
function fieldOf(type: AutomationAction['type'], facts: AutomationTicketFacts): string | null | undefined {
  switch (type) {
    case 'SET_ASSIGNEE':
      return facts.assigneeId;
    case 'SET_PRIORITY':
      return facts.priority;
    case 'SET_TOPIC':
      return facts.topicId;
    case 'SET_STATUS_CATEGORY':
    case 'SET_STATUS':
      return facts.statusId;
    default:
      return undefined;
  }
}

export interface AutomationRuleExecutorDeps {
  readonly tickets: AutomationTicketGateway;
  readonly quickReplies: AutomationQuickReplyDirectory;
  readonly agents: AutomationAgentNotifier;
  readonly runs: AutomationRuleRunLog;
  readonly tally: AutomationTicketTally;
  readonly events: EventRecorder;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
}

/** One application of a rule to a ticket: what it ran on, and the key of its run, its changes and its notices. */
export interface AutomationRuleApplication {
  readonly tenantId: TenantId;
  readonly ticketId: string;
  /** The event the rule ran on; `null` for the hourly check of a rule by time. */
  readonly event: AutomationEvent | null;
  /** The key of the run and the root of the automation's chain: the id of the ticket's event, or of the application of a rule by time. */
  readonly triggerEventId: string;
}

/** What a pass over one ticket knows of it while it goes down the rules. */
export interface AutomationPass {
  facts: AutomationTicketFacts;
  /** Read again before the next rule: a rule changed something. */
  stale: boolean;
  changes: number;
}

/**
 * ADR-0085 §3, §4: runs the actions of one rule on one ticket, in order, each through ticketing with the rule's actor and the automation's chain, and logs the
 * rule's run. What an action cannot do is logged and stops neither the other actions nor the other rules. After `AUTOMATION_TICKET_CHANGE_LIMIT` changes of a
 * ticket's fields and notes, the rules change nothing more of it: the ticket is flagged once (`AUTOMATION_TICKET_LIMIT_REACHED`), and the notices still run.
 * The rules by event and the rules by time apply their rules through it, so both act the same way.
 */
export class AutomationRuleExecutor {
  constructor(private readonly deps: AutomationRuleExecutorDeps) {}

  /** A pass that starts from the facts read and the changes the rules made to the ticket so far. */
  async passOf(facts: AutomationTicketFacts): Promise<AutomationPass> {
    return { facts, stale: false, changes: await this.deps.tally.changesOf(facts.ticketId) };
  }

  /** The ticket as it is now: read again only when an action changed it since it was last read. */
  async current(pass: AutomationPass, ticketId: string): Promise<AutomationTicketFacts | undefined> {
    if (!pass.stale) return pass.facts;
    const fresh = await this.deps.tickets.factsOf(ticketId);
    if (fresh.isNone()) return undefined;
    pass.facts = fresh.unwrap();
    pass.stale = false;
    return pass.facts;
  }

  async apply(rule: AutomationRule, application: AutomationRuleApplication, pass: AutomationPass): Promise<void> {
    const actor: AutomationActor = { type: 'AUTOMATION', tenantId: application.tenantId, productId: rule.productId, ruleId: rule.id };
    const ctx = this.deps.contexts.create({ actor, correlationId: automationCorrelationOf(application.triggerEventId), causationId: application.triggerEventId });
    const actions: AutomationActionRun[] = [];
    for (const [index, action] of rule.actions.entries()) {
      const counted = COUNTED.has(action.type);
      if (counted && pass.changes >= AUTOMATION_TICKET_CHANGE_LIMIT) {
        actions.push({ type: action.type, outcome: 'REFUSED', code: LIMIT_REACHED_CODE });
        continue;
      }
      const before = await this.fieldNow(action, application.ticketId, pass);
      const outcome = await this.run(action, rule, actor, application, pass, ctx.correlationId, index);
      if (outcome.outcome === 'DONE') pass.stale = true;
      const change = outcome.outcome === 'REFUSED' ? undefined : await this.changeSince(before, action, application.ticketId, pass);
      actions.push({ type: action.type, ...outcome, ...(change === undefined ? {} : { change }) });
      if (outcome.outcome !== 'DONE') continue;
      if (counted) await this.count(rule, application, pass, changeKeyOf(application.triggerEventId, rule.id, index));
    }
    const { ticketId, event, triggerEventId } = application;
    await this.deps.runs.record({ id: ctx.nextId(), ruleId: rule.id, productId: rule.productId, ticketId, event, triggerEventId, ranAt: ctx.now, actions });
  }

  /** The field an action sets, as the ticket has it now; `undefined` for an action that sets none, or a ticket that is gone. */
  private async fieldNow(action: AutomationAction, ticketId: string, pass: AutomationPass): Promise<string | null | undefined> {
    if (fieldOf(action.type, pass.facts) === undefined) return undefined; // a note, a tag or a notice: nothing to read
    const facts = await this.current(pass, ticketId);
    return facts === undefined ? undefined : fieldOf(action.type, facts);
  }

  /** What the action changed, read from the ticket and not from the action: only ticketing knows the status a category led to. */
  private async changeSince(before: string | null | undefined, action: AutomationAction, ticketId: string, pass: AutomationPass): Promise<AutomationFieldChange | undefined> {
    if (before === undefined) return undefined;
    const after = await this.fieldNow(action, ticketId, pass);
    return after === undefined ? undefined : { from: before, to: after };
  }

  private async run(action: AutomationAction, rule: AutomationRule, actor: AutomationActor, application: AutomationRuleApplication, pass: AutomationPass, correlationId: string, actionIndex: number): Promise<AutomationActionOutcome> {
    const { ticketId, triggerEventId, event } = application;
    if (action.type === 'SEND_CUSTOMER_NOTICE') return this.deps.tickets.noticeCustomer({ actor, ticketId, triggerEventId, event }); // golden rule 1
    if (action.type === 'NOTIFY_AGENTS') {
      // Whom «the assignee» and «the owner team» mean is read now: an earlier action of the rule may have changed them.
      const facts = await this.current(pass, ticketId);
      if (facts === undefined) return { outcome: 'UNCHANGED' };
      const { assigneeId, ownerTeamId } = facts;
      return this.deps.agents.notify({ actor, ticketId, recipients: action.recipients, assigneeId, ownerTeamId, ruleName: rule.name, text: action.text, triggerEventId });
    }
    const change = await this.changeOf(action, rule, { triggerEventId, actionIndex });
    if (change.isErr()) return { outcome: 'REFUSED', code: change.unwrapErr() };
    return this.deps.tickets.change({ actor, ticketId, change: change.unwrap(), correlationId });
  }

  /** The ticket change of a field or note action (every one of them: the notices are run apart), or the code that refuses it before ticketing is asked. */
  private async changeOf(action: Exclude<AutomationAction, { readonly type: 'NOTIFY_AGENTS' | 'SEND_CUSTOMER_NOTICE' }>, rule: AutomationRule, place: { readonly triggerEventId: string; readonly actionIndex: number }): Promise<Result<AutomationTicketChange, string>> {
    switch (action.type) {
      case 'SET_ASSIGNEE':
      case 'SET_PRIORITY':
      case 'SET_TOPIC':
      case 'SET_STATUS_CATEGORY':
      case 'SET_STATUS':
      case 'ADD_TICKET_TAG':
      case 'REMOVE_TICKET_TAG':
        return Ok(action);
      case 'ADD_INTERNAL_NOTE': {
        if (action.note.source === 'TEXT') return Ok({ type: 'ADD_INTERNAL_NOTE', ...place, note: { kind: 'TEXT', text: action.note.text } });
        // ADR-0080, ADR-0085 §3: read when the rule runs, so an edit of the reply is what the note says and an archived reply leaves none.
        const template = await this.deps.quickReplies.productReplyTextOf(rule.productId, action.note.quickReplyId);
        if (template.isNone()) return Err(QUICK_REPLY_UNAVAILABLE_CODE);
        return Ok({ type: 'ADD_INTERNAL_NOTE', ...place, note: { kind: 'QUICK_REPLY', template: template.unwrap(), authorName: rule.name } });
      }
    }
  }

  /** One more automatic change of the ticket; the one that reaches the limit flags it, once. */
  private async count(rule: AutomationRule, application: AutomationRuleApplication, pass: AutomationPass, changeKey: string): Promise<void> {
    const { tenantId, ticketId, triggerEventId } = application;
    const ctx = this.deps.contexts.create({ actor: { type: 'AUTOMATION', tenantId, productId: rule.productId, ruleId: rule.id }, correlationId: automationCorrelationOf(triggerEventId), causationId: triggerEventId });
    const before = pass.changes;
    pass.changes = await this.deps.tally.add(ticketId, rule.productId, changeKey, ctx.now);
    if (before >= AUTOMATION_TICKET_CHANGE_LIMIT || pass.changes !== AUTOMATION_TICKET_CHANGE_LIMIT) return; // a key counted before reaches nothing new
    const payload = { ticketId, productId: rule.productId, ruleId: rule.id };
    await this.deps.events.record([eventOf(AUTOMATION_TICKET_LIMIT_REACHED, { type: 'Ticket', id: ticketId, productId: rule.productId }, payload, ctx)]);
    this.deps.logger.warn('automation_ticket_limit_reached', payload);
  }
}
