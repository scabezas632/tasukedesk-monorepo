import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { inTimeRuleScope, matchesConditions } from '../domain/automation-conditions.js';
import type { AutomationTicketFacts } from '../domain/automation-conditions.js';
import type { AutomationRule } from '../domain/automation-rule.js';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import type { AutomationTimeRuleApplication, AutomationTimeRuleApplications } from '../domain/automation-time-rule-application.js';
import type { AutomationTicketGateway } from './ports/automation-ticket.gateway.js';

export interface RearmTimeRulesCommand {
  readonly ticketId: string;
}

/** ADR-0091 §5: the tags of a company changed in a product (`products.company-tags-changed`). */
export interface RearmCompanyTimeRulesCommand {
  readonly productId: string;
  readonly companyId: string;
}

export interface RearmTimeRulesDeps {
  readonly rules: Pick<AutomationRuleRepository, 'findById' | 'listByProduct'>;
  readonly tickets: Pick<AutomationTicketGateway, 'factsOf'>;
  readonly applications: AutomationTimeRuleApplications;
  /** The applications of one rule read at a time on a change of a company's tags; smaller only in tests. */
  readonly pageSize?: number;
}

const PAGE = 100;

/** ADR-0091 §5: a rule by time whose conditions read the tags of the ticket's company. */
const readsCompanyTags = (rule: AutomationRule): boolean =>
  rule.trigger.type === 'TIME' && [...rule.conditions.all, ...rule.conditions.any].some((condition) => condition.field === 'COMPANY_TAG');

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

  /**
   * ADR-0091 §5: «un cambio de etiquetas … de su empresa cuenta como cambio del ticket». The change names a company in a product, never a ticket: only the rules by
   * time of that product whose conditions read the company's tags can stop holding, so each of them walks the tickets it is remembered for, page after page, and
   * forgets those of that company it no longer holds on (the facts read the company's tags as they are now). The tickets of other companies are left as they are:
   * nothing they read changed. Nothing is read when no rule of the product reads a company's tags.
   */
  async executeForCompany(command: RearmCompanyTimeRulesCommand): Promise<void> {
    const companyId = canonicalUuid(command.companyId);
    if (companyId === undefined) return;
    const limit = this.deps.pageSize ?? PAGE;
    for (const rule of (await this.deps.rules.listByProduct(command.productId)).filter(readsCompanyTags)) {
      let after: string | undefined;
      for (;;) {
        const page = await this.deps.applications.ofRule(rule.id, limit, after);
        for (const application of page) {
          const found = await this.deps.tickets.factsOf(application.ticketId);
          const facts = found.isSome() ? found.unwrap() : undefined;
          if (facts !== undefined && facts.companyId !== companyId) continue;
          if (!stillHolds(application, rule, facts)) await this.deps.applications.forget(application.ruleId, application.ticketId, application.statusEnteredAt);
        }
        if (page.length < limit) break;
        after = page[page.length - 1]?.ticketId;
      }
    }
  }
}
