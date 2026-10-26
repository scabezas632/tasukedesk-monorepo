import { inTimeRuleScope, matchesConditions } from '../domain/automation-conditions.js';
import type { AutomationTicketFacts } from '../domain/automation-conditions.js';
import type { AutomationRule } from '../domain/automation-rule.js';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import type { AutomationTimeRuleApplication, AutomationTimeRuleApplications } from '../domain/automation-time-rule-application.js';
import type { AutomationTicketGateway } from './ports/automation-ticket.gateway.js';

export interface RearmTimeRulesCommand {
  readonly ticketId: string;
}

export interface RearmTimeRulesDeps {
  readonly rules: Pick<AutomationRuleRepository, 'findById'>;
  readonly tickets: Pick<AutomationTicketGateway, 'factsOf'>;
  readonly applications: AutomationTimeRuleApplications;
}

/** Whether what a rule by time asked of the ticket when it applied still holds now: the same stay in the status, in the rule's scope, its conditions met. */
function stillHolds(application: AutomationTimeRuleApplication, rule: AutomationRule | undefined, facts: AutomationTicketFacts | undefined): boolean {
  if (rule === undefined || facts === undefined) return false; // the rule was deleted, or the ticket left its product's work
  const { trigger } = rule;
  if (trigger.type !== 'TIME') return false; // edited into a rule by event
  // The time only grows during one stay in a status; a new stay (any change of status, a reopening) restarts it, so the condition stopped holding.
  if (facts.statusEnteredAt.getTime() !== application.statusEnteredAt.getTime()) return false;
  return inTimeRuleScope(trigger, facts) && matchesConditions(rule.conditions, facts);
}

/**
 * ADR-0085 §4, «sin repetirse»: «que deje de cumplirse se registra cuando el ticket cambia, no en la revisión por hora». Run on each change of a ticket, it
 * forgets every rule by time applied to the ticket whose condition no longer holds on the ticket as it is now, so the hourly check applies the rule again
 * once the condition holds again, and a change between two checks is never lost. A rule that still holds stays remembered, so its author never has to
 * negate its own condition. A disabled rule is kept as it is: turning it off changes nothing of the ticket.
 */
export class RearmTimeRules {
  constructor(private readonly deps: RearmTimeRulesDeps) {}

  async execute(command: RearmTimeRulesCommand): Promise<void> {
    const applications = await this.deps.applications.ofTicket(command.ticketId);
    if (applications.length === 0) return;
    const found = await this.deps.tickets.factsOf(command.ticketId);
    const facts = found.isSome() ? found.unwrap() : undefined;
    for (const application of applications) {
      const rule = await this.deps.rules.findById(application.ruleId);
      if (!stillHolds(application, rule.isSome() ? rule.unwrap() : undefined, facts)) await this.deps.applications.forget(application.ruleId, application.ticketId, application.statusEnteredAt);
    }
  }
}
