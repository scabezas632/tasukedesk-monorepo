import { Module } from '@nestjs/common';
import { CannedResponseStoreModule } from '../canned-responses/canned-response-store.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductsModule } from '../products/products.module.js';
import { AGENT_PRODUCT_ACCESS } from '../products/products.tokens.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { ProductConfigurationPolicy } from '../shared/kernel/product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../shared/kernel/product-member-read.policy.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import {
  CreateAutomationRule,
  DeleteAutomationRule,
  DisableAutomationRule,
  EnableAutomationRule,
  GetAutomationRule,
  ListAutomationRuleRuns,
  ListAutomationRuleLabels,
  ListAutomationRules,
  ReorderAutomationRules,
  UpdateAutomationRule,
} from './application/automation-rule-administration.js';
import type { AutomationRuleAdministrationDeps } from './application/automation-rule-administration.js';
import { CheckStatusAction } from './application/check-status-action.js';
import { TryAutomationRule } from './application/try-automation-rule.js';
import type { AutomationAgentNotifier } from './application/ports/automation-agent.notifier.js';
import type { AutomationTrialTickets } from './application/ports/automation-trial.js';
import type { AutomationAgentDirectory } from './application/ports/automation-agent.directory.js';
import type { AutomationProductDirectory } from './application/ports/automation-product.directory.js';
import type { AutomationQuickReplyDirectory } from './application/ports/automation-quick-reply.directory.js';
import type { AutomationTicketDirectory } from './application/ports/automation-ticket.directory.js';
import { AutomationRuleStoreModule } from './automation-rule-store.module.js';
import { AUTOMATION_PRODUCT_DIRECTORY, AUTOMATION_QUICK_REPLY_DIRECTORY, AUTOMATION_RULE_ADMINISTRATION_DEPS, AUTOMATION_RULE_ORDER_REPOSITORY, AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_RUN_LOG, AUTOMATION_TICKET_DIRECTORY, AUTOMATION_TICKET_TALLY, AUTOMATION_TIME_RULE_APPLICATIONS, AUTOMATION_TRIAL_AGENT_NOTIFIER, AUTOMATION_TRIAL_TICKETS } from './automations.tokens.js';
import type { AutomationRuleRunLog, AutomationTicketTally } from './domain/automation-rule-run.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from './domain/automation-rule.repository.js';
import type { AutomationTimeRuleApplications } from './domain/automation-time-rule-application.js';
import { AutomationRulesController } from './infrastructure/http/automation-rules.controller.js';

const useCase = <T>(type: new (deps: AutomationRuleAdministrationDeps) => T) => ({ provide: type, useFactory: (deps: AutomationRuleAdministrationDeps) => new type(deps), inject: [AUTOMATION_RULE_ADMINISTRATION_DEPS] });

/**
 * The automation rules of ADR-0085: Nest wiring only. The application classes are plain TypeScript built here. What they ask of other contexts comes through
 * ports those contexts bind: products (topics, statuses, teams), identity (an agent's role in a product, the agent guard), canned-responses (product quick
 * replies), ticketing (the tickets of the history, and the one a rule is tried on) and notifications (who a rule in trial would tell). The engine that runs the rules is `AutomationEngineModule`.
 */
@Module({
  imports: [SharedModule, MongoModule, AutomationRuleStoreModule, ProductsModule, IdentityModule, CannedResponseStoreModule, TicketingModule, NotificationsModule],
  controllers: [AutomationRulesController],
  providers: [
    {
      provide: AUTOMATION_RULE_ADMINISTRATION_DEPS,
      useFactory: (
        rules: AutomationRuleRepository,
        orders: AutomationRuleOrderRepository,
        products: AutomationProductDirectory,
        agents: AutomationAgentDirectory,
        quickReplies: AutomationQuickReplyDirectory,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        applications: AutomationTimeRuleApplications,
      ): AutomationRuleAdministrationDeps => ({ rules, orders, products, agents, quickReplies, applications, policy: new ProductConfigurationPolicy(), unitOfWork, contexts }),
      // AGENT_PRODUCT_ACCESS: identity's role of an agent in a product, the same adapter ticketing asks to assign a ticket (ADR-0063 §3).
      inject: [AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_ORDER_REPOSITORY, AUTOMATION_PRODUCT_DIRECTORY, AGENT_PRODUCT_ACCESS, AUTOMATION_QUICK_REPLY_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AUTOMATION_TIME_RULE_APPLICATIONS],
    },
    {
      provide: ListAutomationRules,
      useFactory: (deps: AutomationRuleAdministrationDeps, runs: AutomationRuleRunLog) => new ListAutomationRules({ ...deps, runs }),
      inject: [AUTOMATION_RULE_ADMINISTRATION_DEPS, AUTOMATION_RULE_RUN_LOG],
    },
    {
      provide: ListAutomationRuleLabels,
      useFactory: (rules: AutomationRuleRepository, products: AutomationProductDirectory) => new ListAutomationRuleLabels(rules, products, new ProductMemberReadPolicy()),
      inject: [AUTOMATION_RULE_REPOSITORY, AUTOMATION_PRODUCT_DIRECTORY],
    },
    useCase(GetAutomationRule),
    useCase(CreateAutomationRule),
    useCase(UpdateAutomationRule),
    useCase(EnableAutomationRule),
    useCase(DisableAutomationRule),
    useCase(DeleteAutomationRule),
    useCase(ReorderAutomationRules),
    useCase(CheckStatusAction),
    {
      provide: ListAutomationRuleRuns,
      useFactory: (deps: AutomationRuleAdministrationDeps, runs: AutomationRuleRunLog, tickets: AutomationTicketDirectory) => new ListAutomationRuleRuns({ ...deps, runs, tickets }),
      inject: [AUTOMATION_RULE_ADMINISTRATION_DEPS, AUTOMATION_RULE_RUN_LOG, AUTOMATION_TICKET_DIRECTORY],
    },
    {
      provide: TryAutomationRule,
      useFactory: (deps: AutomationRuleAdministrationDeps, tickets: AutomationTicketDirectory, trials: AutomationTrialTickets, agents: AutomationAgentNotifier, tally: AutomationTicketTally) =>
        new TryAutomationRule({ policy: deps.policy, products: deps.products, quickReplies: deps.quickReplies, contexts: deps.contexts, tickets, trials, agents, tally }),
      inject: [AUTOMATION_RULE_ADMINISTRATION_DEPS, AUTOMATION_TICKET_DIRECTORY, AUTOMATION_TRIAL_TICKETS, AUTOMATION_TRIAL_AGENT_NOTIFIER, AUTOMATION_TICKET_TALLY],
    },
  ],
})
export class AutomationsModule {}
