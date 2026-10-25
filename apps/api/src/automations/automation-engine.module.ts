import { Inject, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { CannedResponseStoreModule } from '../canned-responses/canned-response-store.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import type { AutomationAgentNotifier } from './application/ports/automation-agent.notifier.js';
import type { AutomationQuickReplyDirectory } from './application/ports/automation-quick-reply.directory.js';
import type { AutomationTicketGateway } from './application/ports/automation-ticket.gateway.js';
import { RunEventRules } from './application/run-event-rules.js';
import { AutomationRuleStoreModule } from './automation-rule-store.module.js';
import { AUTOMATION_AGENT_NOTIFIER, AUTOMATION_QUICK_REPLY_DIRECTORY, AUTOMATION_RULE_ORDER_REPOSITORY, AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_RUN_LOG, AUTOMATION_TICKET_GATEWAY, AUTOMATION_TICKET_TALLY } from './automations.tokens.js';
import type { AutomationRuleRunLog, AutomationTicketTally } from './domain/automation-rule-run.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from './domain/automation-rule.repository.js';
import { AutomationEventRulesHandler } from './infrastructure/messaging/automation-event-rules.handler.js';

/**
 * The engine of the rules by event (ADR-0085 §4): Nest wiring only. It reads the rules through their store and acts on tickets through the port ticketing binds
 * (`AUTOMATION_TICKET_GATEWAY`), so it imports ticketing and ticketing never imports it. The handler of the ticket's events is registered here.
 */
@Module({
  imports: [SharedModule, EventingModule, AutomationRuleStoreModule, TicketingModule, CannedResponseStoreModule, NotificationsModule],
  providers: [
    {
      provide: RunEventRules,
      useFactory: (
        rules: AutomationRuleRepository,
        orders: AutomationRuleOrderRepository,
        tickets: AutomationTicketGateway,
        quickReplies: AutomationQuickReplyDirectory,
        agents: AutomationAgentNotifier,
        runs: AutomationRuleRunLog,
        tally: AutomationTicketTally,
        events: EventRecorder,
        contexts: DomainContextFactory,
      ) => new RunEventRules({ rules, orders, tickets, quickReplies, agents, runs, tally, events, contexts, logger: new NestAppLogger('AutomationEngine') }),
      inject: [AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_ORDER_REPOSITORY, AUTOMATION_TICKET_GATEWAY, AUTOMATION_QUICK_REPLY_DIRECTORY, AUTOMATION_AGENT_NOTIFIER, AUTOMATION_RULE_RUN_LOG, AUTOMATION_TICKET_TALLY, EVENT_RECORDER, DOMAIN_CONTEXT_FACTORY],
    },
  ],
})
export class AutomationEngineModule implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(RunEventRules) private readonly rules: RunEventRules,
  ) {}

  onModuleInit(): void {
    this.registry.register(new AutomationEventRulesHandler(this.rules));
  }
}
