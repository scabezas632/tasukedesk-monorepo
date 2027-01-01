import type { AutomationCustomerNoticeCommand, AutomationTicketGateway } from '../../../automations/application/ports/automation-ticket.gateway.js';
import type { AutomationTrialDraft, AutomationTrialTickets } from '../../../automations/application/ports/automation-trial.js';
import type { AutomationActionOutcome } from '../../../automations/domain/automation-rule-run.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { trialPort } from '../../../shared/application/trial-port.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import { None, Ok, Some } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { AddInternalNote } from '../../application/add-internal-note.js';
import { AssignTicket } from '../../application/assign-ticket.js';
import { ChangeTicketPriority } from '../../application/change-ticket-priority.js';
import { ChangeTicketTags } from '../../application/change-ticket-tags.js';
import { ChangeTicketTopic } from '../../application/change-ticket-topic.js';
import { MoveTicketToCategory } from '../../application/move-ticket-to-category.js';
import { MoveTicketToStatus } from '../../application/move-ticket-to-status.js';
import type { CompanyTagDirectory } from '../../application/ports/company-tag.directory.js';
import type { CustomFieldFormDirectory } from '../../application/ports/custom-field-form.directory.js';
import type { OpenEscalationsReader } from '../../application/ports/open-escalations.reader.js';
import type { ProductAgentDirectory } from '../../application/ports/product-agent.directory.js';
import type { ReplySettingsDirectory } from '../../application/ports/reply-settings.directory.js';
import type { SlaTermsDirectory } from '../../application/ports/sla-terms.directory.js';
import type { StatusDirectory } from '../../application/ports/status.directory.js';
import type { SystemNoticeLog } from '../../application/ports/system-notice.log.js';
import type { TagDirectory } from '../../application/ports/tag.directory.js';
import type { TopicDirectory } from '../../application/ports/topic.directory.js';
import type { WorkflowDirectory } from '../../application/ports/workflow.directory.js';
import { SlaNoticeTasks } from '../../application/sla-notice-tasks.js';
import { missingFieldsNoticeOf, notifiedRecently, openingOriginOf, recipientFactsOf } from '../../application/system-notice-guards.js';
import type { MissingFieldsDeps, OpeningOriginDeps, RecipientFactsDeps } from '../../application/system-notice-guards.js';
import { systemNoticeRefusal, SystemNoticeKind } from '../../application/system-notice.policy.js';
import type { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { TicketSlaKeeper } from '../../application/ticket-sla-keeper.js';
import { TicketSlaReadout } from '../../application/ticket-sla-readout.js';
import { TransitionTicket } from '../../application/transition-ticket.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import type { TicketDependencyRepository } from '../../domain/ticket-dependency.repository.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import { TicketingAutomationGateway } from './ticketing-automation.gateway.js';

/** The stores a trial reads, by the only methods it may call on them: none of them writes. */
export interface TicketingAutomationTrialDeps extends OpeningOriginDeps, RecipientFactsDeps, MissingFieldsDeps {
  readonly tickets: Pick<TicketRepository, 'findById' | 'findByIds'>;
  readonly dependencies: Pick<TicketDependencyRepository, 'listByOriginTicket' | 'findByDependentTicket'>;
  readonly notices: Pick<SystemNoticeLog, 'lastSentAt' | 'uncertainOther'>;
  readonly statuses: StatusDirectory;
  readonly workflows: WorkflowDirectory;
  readonly escalations: OpenEscalationsReader;
  readonly agents: ProductAgentDirectory;
  readonly topics: TopicDirectory;
  readonly tags: TagDirectory;
  readonly companyTags: CompanyTagDirectory;
  readonly customFields: Pick<CustomFieldFormDirectory, 'catalogOf' | 'formOf'>;
  readonly settings: ReplySettingsDirectory;
  readonly slaTerms: SlaTermsDirectory;
  readonly access: TicketAccessPolicy;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
}

const SILENT: AppLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** The tickets of one trial: read from the store, and kept here once an action changes them, so the next action and the facts read the change. */
function trialTickets(stored: TicketingAutomationTrialDeps['tickets']): TicketRepository {
  const kept = new Map<string, TicketSnapshot>();
  const keptOf = (id: string): Ticket | undefined => {
    const snapshot = kept.get(canonicalUuid(id) ?? id);
    return snapshot === undefined ? undefined : Ticket.fromSnapshot(snapshot);
  };
  return trialPort<TicketRepository>('TicketRepository', {
    findById: async (id) => {
      const mine = keptOf(id);
      return mine === undefined ? stored.findById(id) : Some(mine);
    },
    findByIds: async (ids) => (await stored.findByIds(ids)).map((ticket) => keptOf(ticket.id) ?? ticket),
    save: (ticket) => {
      const snapshot = ticket.toSnapshot();
      kept.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 }); // its events are never read, so they go nowhere
      return Promise.resolve(Ok(undefined));
    },
  });
}

/**
 * Ticketing's side of the trial of a rule (ADR-0148 §5): the gateway of the engine over the same use cases, built for each trial on ports that read the stores and
 * keep what is written in memory. Nothing is repeated here of what a change may do (the workflow, golden rule 6, the limits of an automation), and a method no
 * trial names fails (`trialPort`) instead of reaching a store.
 *
 * A notice to the customer is never scheduled: it answers whether it would leave, by the same guards the notice asks when it runs (golden rule 1). The limit per
 * address is left out: it counts what was sent, and a trial sends nothing.
 */
export class TicketingAutomationTrial implements AutomationTrialTickets {
  constructor(private readonly deps: TicketingAutomationTrialDeps) {}

  /** ADR-0154 §6: the ticket is the dependent ticket of a dependency, so it was opened by an internal request. */
  async isInternalRequest(ticketId: string): Promise<boolean> {
    return (await this.deps.dependencies.findByDependentTicket(canonicalUuid(ticketId) ?? ticketId)).isSome();
  }

  open({ noticeTemplate }: AutomationTrialDraft = {}): AutomationTicketGateway {
    const { statuses, workflows, escalations, agents, topics, tags, companyTags, customFields, settings, slaTerms, access, clock, contexts } = this.deps;
    const tickets = trialTickets(this.deps.tickets);
    const messages = trialPort<MessageRepository>('MessageRepository', { findById: () => Promise.resolve(None), save: () => Promise.resolve(Ok(undefined)) });
    const scheduler = trialPort<Scheduler>('Scheduler', { schedule: () => Promise.resolve({ id: 'trial', created: true }), cancelByKey: () => Promise.resolve(false) });
    const unitOfWork = trialPort<UnitOfWork>('UnitOfWork', { run: (work) => work(), afterCommit: () => undefined });
    const dependencies = trialPort<TicketDependencyRepository>('TicketDependencyRepository', { listByOriginTicket: (id) => this.deps.dependencies.listByOriginTicket(id) });
    const sla = new TicketSlaKeeper(slaTerms, SILENT, new SlaNoticeTasks(scheduler));
    const transition = new TransitionTicket(tickets, workflows, escalations, access, unitOfWork, contexts, sla, dependencies);
    const gateway = new TicketingAutomationGateway({
      tickets,
      sla: new TicketSlaReadout(slaTerms, clock),
      assign: new AssignTicket(tickets, statuses, agents, access, unitOfWork, contexts),
      changePriority: new ChangeTicketPriority(tickets, statuses, access, unitOfWork, contexts, sla),
      changeTopic: new ChangeTicketTopic(tickets, statuses, topics, access, unitOfWork, contexts),
      moveToCategory: new MoveTicketToCategory({ tickets, statuses, workflows, access, transition }),
      moveToStatus: new MoveTicketToStatus({ tickets, access, transition }),
      addNote: new AddInternalNote(tickets, messages, statuses, access, unitOfWork, contexts),
      changeTags: new ChangeTicketTags(tickets, tags, access, unitOfWork, contexts),
      tags,
      companyTags,
      customFields,
      customerLanguageOf: async (productId) => (await settings.replySettingsFor(productId)).map((product) => product.customerLanguage).unwrapOr(CustomerLanguage.ES),
      productNameOf: async (productId) => (await settings.replySettingsFor(productId)).map((product) => product.productName).unwrapOr(''),
      access,
      scheduler,
      clock,
    });
    return trialPort<AutomationTicketGateway>('AutomationTicketGateway', {
      factsOf: (ticketId) => gateway.factsOf(ticketId),
      change: (command) => gateway.change(command),
      noticeCustomer: async (command) => {
        const scheduled = await gateway.noticeCustomer(command);
        return scheduled.outcome === 'DONE' ? this.noticeOutcomeOf(command, tickets, noticeTemplate) : scheduled;
      },
    });
  }

  /**
   * Whether the notice would leave for the ticket as the trial has it. The rule being tried is the one that sends it, so it counts as on; one on «escalation
   * created» keeps the guards of the escalation notice (ADR-0085 §9), with its window open: the trial supposes the event just happened. One that asks for the missing
   * fields would leave only while there is something to ask for (ADR-0145 §3); the trial asks for nothing and makes no link.
   */
  private async noticeOutcomeOf(command: AutomationCustomerNoticeCommand, tickets: TicketRepository, template: string | undefined): Promise<AutomationActionOutcome> {
    const ticket = (await tickets.findById(command.ticketId)).unwrap();
    const snapshot = ticket.toSnapshot();
    const { state } = snapshot;
    const onEscalation = command.event === 'ESCALATION_CREATED';
    const refusal = systemNoticeRefusal({
      kind: SystemNoticeKind.AUTOMATION_NOTICE,
      frozen: ticket.frozen,
      source: snapshot.source,
      ticketState: state.type,
      discardReason: null,
      acknowledgementEnabled: false,
      escalationNoticeEnabled: false,
      satisfactionSurveyEnabled: false,
      automationNoticeEnabled: true,
      automationOnEscalation: onEscalation,
      statusCategory: state.type === 'PRODUCT' ? state.statusCategory : null,
      escalationWindowOpen: onEscalation,
      notifiedRecently: onEscalation && (await notifiedRecently(this.deps.notices, snapshot.id, command.triggerEventId, this.deps.clock.now())),
      senderAuthenticated: (await openingOriginOf(this.deps, snapshot.id)).senderAuthenticated,
      ...(await recipientFactsOf(this.deps, snapshot)),
    });
    const stopped = refusal ?? (template === undefined ? undefined : (await missingFieldsNoticeOf(this.deps, { template, byTime: command.event === null }, snapshot))?.refusal);
    return stopped === undefined ? { outcome: 'DONE' } : { outcome: 'REFUSED', code: stopped };
  }
}
