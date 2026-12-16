import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { matchesConditions } from '../domain/automation-conditions.js';
import type { AutomationEvent, OriginTicketState } from '../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import { AutomationRuleExecutor } from './automation-rule-executor.js';
import type { AutomationRuleExecutorDeps } from './automation-rule-executor.js';
import { enabledRulesOf } from './enabled-rules.js';

export interface RunEventRulesCommand {
  readonly tenantId: TenantId;
  readonly event: AutomationEvent;
  readonly ticketId: string;
  readonly productId: string;
  /** The id of the ticket's event: the key of each rule's run and the root of the automation's chain. */
  readonly triggerEventId: string;
  /** ADR-0149 §2: on «Se deriva a un equipo», the team the ticket reached, which «Equipo de la derivación» looks at. */
  readonly escalationTeamId?: string;
  /** ADR-0151 §2: on «Se abre una solicitud interna», the product the request was opened to, which «Producto de la solicitud» looks at. */
  readonly internalRequestProductId?: string;
  /** ADR-0154 §4: on «Termina el ticket de origen», the state the origin ticket ended in, which «Estado del ticket de origen» looks at. */
  readonly originState?: OriginTicketState;
}

export interface RunEventRulesDeps extends AutomationRuleExecutorDeps {
  readonly rules: AutomationRuleRepository;
  readonly orders: AutomationRuleOrderRepository;
}

/**
 * ADR-0085 §4: the rules by event of a ticket's product, run for one event of the ticket, called by the handler of the ticket's events (inside its inbox: the
 * whole pass commits once, with the inbox row). Every ENABLED rule of that event, in the order of the product's list, whose conditions hold on the ticket as it
 * is when the rule's turn comes: its actions run in order through the `AutomationRuleExecutor`, and a rule that says «no seguir» ends the pass.
 */
export class RunEventRules {
  private readonly executor: AutomationRuleExecutor;

  constructor(private readonly deps: RunEventRulesDeps) {
    this.executor = new AutomationRuleExecutor(deps);
  }

  async execute(command: RunEventRulesCommand): Promise<void> {
    const rules = await enabledRulesOf(this.deps, command.productId, (rule) => rule.trigger.type === 'EVENT' && rule.trigger.event === command.event);
    if (rules.length === 0) return;
    const facts = await this.deps.tickets.factsOf(command.ticketId);
    if (facts.isNone() || facts.unwrap().productId !== command.productId) return;
    const pass = await this.executor.passOf(facts.unwrap());
    const { tenantId, ticketId, event, triggerEventId } = command;

    const escalation = command.escalationTeamId === undefined ? {} : { escalationTeamId: command.escalationTeamId };
    const request = command.internalRequestProductId === undefined ? {} : { internalRequestProductId: command.internalRequestProductId };

    const origin = command.originState === undefined ? {} : { originTicketState: command.originState };

    for (const rule of rules) {
      const facts = await this.executor.current(pass, ticketId);
      if (facts === undefined) return; // a rule took it out of its product's work (it cannot today): nothing more applies
      if (!matchesConditions(rule.conditions, { ...facts, ...escalation, ...request, ...origin })) continue;
      await this.executor.apply(rule, { tenantId, ticketId, event, triggerEventId }, pass);
      if (rule.stopProcessing) return;
    }
  }
}
