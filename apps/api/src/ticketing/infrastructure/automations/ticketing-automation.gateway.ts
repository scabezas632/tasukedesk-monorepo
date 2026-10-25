import type { AutomationTicketChangeCommand, AutomationTicketGateway } from '../../../automations/application/ports/automation-ticket.gateway.js';
import type { AutomationTicketFacts } from '../../../automations/domain/automation-conditions.js';
import type { AutomationActionOutcome } from '../../../automations/domain/automation-rule-run.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AssignTicket } from '../../application/assign-ticket.js';
import type { ChangeTicketPriority } from '../../application/change-ticket-priority.js';
import type { ChangeTicketTopic } from '../../application/change-ticket-topic.js';
import { changeOutcomeOf } from '../../application/move-ticket-to-category.js';
import type { MoveTicketToCategory, TicketChangeResult } from '../../application/move-ticket-to-category.js';
import type { TicketSlaReadout } from '../../application/ticket-sla-readout.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';

export interface TicketingAutomationGatewayDeps {
  readonly tickets: TicketRepository;
  readonly sla: Pick<TicketSlaReadout, 'viewerFor'>;
  readonly assign: Pick<AssignTicket, 'execute'>;
  readonly changePriority: Pick<ChangeTicketPriority, 'execute'>;
  readonly changeTopic: Pick<ChangeTicketTopic, 'execute'>;
  readonly moveToCategory: Pick<MoveTicketToCategory, 'execute'>;
}

/** A refusal is an outcome; a conflicting write is not: thrown, so the whole event is handled again on the ticket as it is now. */
function outcomeOf(ticketId: string, result: TicketChangeResult): AutomationActionOutcome {
  if (result.outcome === 'CHANGED') return { outcome: 'DONE' };
  if (result.outcome === 'UNCHANGED') return { outcome: 'UNCHANGED' };
  const code = result.refusal?.code ?? 'REFUSED';
  if (code === 'CONCURRENT_MODIFICATION') throw new ConcurrencyError('Ticket', ticketId);
  return { outcome: 'REFUSED', code };
}

const outcomeOfResult = <T>(ticketId: string, result: Result<T, DomainError>, changed: (value: T) => boolean): AutomationActionOutcome =>
  outcomeOf(ticketId, changeOutcomeOf(ticketId, result, changed));

/**
 * Ticketing's side of the automations port (ADR-0085 §2, §3): the facts of a product ticket a rule's conditions read, and each change of a rule through the
 * use case of the change by hand, with the rule's actor and the automation's correlation. Who may is those use cases' (golden rule 9): the policy lets an
 * automation act only on the tickets of its rule's product, and a transition only along an edge that asks nothing of who moves (decision 3a).
 */
export class TicketingAutomationGateway implements AutomationTicketGateway {
  constructor(private readonly deps: TicketingAutomationGatewayDeps) {}

  async factsOf(ticketId: string): Promise<Option<AutomationTicketFacts>> {
    const id = canonicalUuid(ticketId);
    const found = id === undefined ? None : await this.deps.tickets.findById(id);
    if (found.isNone()) return None;
    const snapshot = found.unwrap().toSnapshot();
    const { state, productId, ownerTeamId } = snapshot;
    if (state.type !== TicketStateType.PRODUCT || productId === null || ownerTeamId === null) return None;
    const sla = (await this.deps.sla.viewerFor([productId]))(productId, snapshot.sla);
    return Some({
      ticketId: snapshot.id,
      productId,
      channel: snapshot.source,
      topicId: snapshot.topicId,
      priority: snapshot.priority,
      assigneeId: snapshot.assigneeId,
      ownerTeamId,
      companyId: snapshot.contact.companyId,
      statusId: state.statusId,
      statusCategory: state.statusCategory,
      sla: { FIRST_RESPONSE: sla?.firstResponse.standing ?? null, RESOLUTION: sla?.resolution.standing ?? null },
    });
  }

  async change(command: AutomationTicketChangeCommand): Promise<AutomationActionOutcome> {
    const { actor, ticketId, change, correlationId } = command;
    const base = { actor, ticketId, correlationId };
    switch (change.type) {
      case 'SET_ASSIGNEE':
        return outcomeOfResult(ticketId, await this.deps.assign.execute({ ...base, assigneeId: change.agentId }), (r) => r.changed);
      case 'SET_PRIORITY':
        return outcomeOfResult(ticketId, await this.deps.changePriority.execute({ ...base, priority: change.priority }), (r) => r.changed);
      case 'SET_TOPIC':
        return outcomeOfResult(ticketId, await this.deps.changeTopic.execute({ ...base, topicId: change.topicId }), (r) => r.changed);
      case 'SET_STATUS_CATEGORY':
        return outcomeOf(ticketId, await this.deps.moveToCategory.execute({ ...base, category: change.category }));
    }
  }
}
