import { Inject, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { CannedResponseStoreModule } from '../canned-responses/canned-response-store.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ProductsModule } from '../products/products.module.js';
import type { AutomationRuleExecutorDeps } from './application/automation-rule-executor.js';
import type { AutomationAgentNotifier } from './application/ports/automation-agent.notifier.js';
import type { AutomationProductList, AutomationProductNotices } from './application/ports/automation-product.directory.js';
import { FinishNoticeRuleRollout } from './application/finish-notice-rule-rollout.js';
import type { AutomationQuickReplyDirectory } from './application/ports/automation-quick-reply.directory.js';
import type { AutomationTicketGateway } from './application/ports/automation-ticket.gateway.js';
import { RunEventRules } from './application/run-event-rules.js';
import { RearmTimeRules } from './application/rearm-time-rules.js';
import { RunTimeRules } from './application/run-time-rules.js';
import { SeedExampleRules } from './application/seed-example-rules.js';
import { AutomationRuleStoreModule } from './automation-rule-store.module.js';
import { AUTOMATION_AGENT_NOTIFIER, AUTOMATION_QUICK_REPLY_DIRECTORY, AUTOMATION_RULE_ORDER_REPOSITORY, AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_RUN_LOG, AUTOMATION_TICKET_GATEWAY, AUTOMATION_TICKET_TALLY, AUTOMATION_TIME_RULE_APPLICATIONS, AUTOMATION_EXAMPLE_SEEDS, AUTOMATION_NOTICE_RULE_SEEDS, AUTOMATION_PENDING_RULES, AUTOMATION_PRODUCT_LIST, AUTOMATION_PRODUCT_NOTICES } from './automations.tokens.js';
import type { AutomationExampleSeeds } from './domain/automation-rule-examples.js';
import type { AutomationNoticeRuleSeeds } from './domain/automation-notice-rules.js';
import type { AutomationRuleRunLog, AutomationTicketTally } from './domain/automation-rule-run.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository, PendingAutomationRules } from './domain/automation-rule.repository.js';
import type { AutomationTimeRuleApplications } from './domain/automation-time-rule-application.js';
import { AutomationEventRulesHandler } from './infrastructure/messaging/automation-event-rules.handler.js';
import { AutomationExamplesHandler } from './infrastructure/messaging/automation-examples.handler.js';
import { AutomationTimeRulesRearmHandler } from './infrastructure/messaging/automation-time-rules-rearm.handler.js';
import { AutomationTimeRulesScheduleHandler } from './infrastructure/messaging/automation-time-rules-schedule.handler.js';
import { RunTimeRulesTaskHandler } from './infrastructure/scheduling/run-time-rules.task-handler.js';
import { FinishNoticeRuleRolloutTaskHandler } from './infrastructure/scheduling/finish-notice-rule-rollout.task-handler.js';

/** What the executor of a rule needs, shared by the rules by event and by time (ADR-0085 §3, §4). */
const EXECUTOR_DEPS = Symbol('AutomationRuleExecutorDeps');

/**
 * The engine of the rules (ADR-0085 §4): Nest wiring only. It reads the rules through their store and acts on tickets through the port ticketing binds
 * (`AUTOMATION_TICKET_GATEWAY`), so it imports ticketing and ticketing never imports it. The handlers of the ticket's, the rules' and the products' events
 * and the hourly check of the rules by time are registered here.
 */
@Module({
  imports: [SharedModule, MongoModule, EventingModule, SchedulingModule, AutomationRuleStoreModule, TicketingModule, CannedResponseStoreModule, NotificationsModule, ProductsModule],
  providers: [
    {
      provide: EXECUTOR_DEPS,
      useFactory: (
        tickets: AutomationTicketGateway,
        quickReplies: AutomationQuickReplyDirectory,
        agents: AutomationAgentNotifier,
        runs: AutomationRuleRunLog,
        tally: AutomationTicketTally,
        events: EventRecorder,
        contexts: DomainContextFactory,
      ): AutomationRuleExecutorDeps => ({ tickets, quickReplies, agents, runs, tally, events, contexts, logger: new NestAppLogger('AutomationEngine') }),
      inject: [AUTOMATION_TICKET_GATEWAY, AUTOMATION_QUICK_REPLY_DIRECTORY, AUTOMATION_AGENT_NOTIFIER, AUTOMATION_RULE_RUN_LOG, AUTOMATION_TICKET_TALLY, EVENT_RECORDER, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RunEventRules,
      useFactory: (executor: AutomationRuleExecutorDeps, rules: AutomationRuleRepository, orders: AutomationRuleOrderRepository) => new RunEventRules({ ...executor, rules, orders }),
      inject: [EXECUTOR_DEPS, AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_ORDER_REPOSITORY],
    },
    {
      provide: RunTimeRules,
      useFactory: (executor: AutomationRuleExecutorDeps, rules: AutomationRuleRepository, orders: AutomationRuleOrderRepository, unitOfWork: UnitOfWork, applications: AutomationTimeRuleApplications) =>
        new RunTimeRules({ ...executor, rules, orders, unitOfWork, applications }),
      inject: [EXECUTOR_DEPS, AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_ORDER_REPOSITORY, UNIT_OF_WORK, AUTOMATION_TIME_RULE_APPLICATIONS],
    },
    {
      provide: SeedExampleRules,
      useFactory: (
        rules: AutomationRuleRepository,
        orders: AutomationRuleOrderRepository,
        seeds: AutomationExampleSeeds,
        noticeSeeds: AutomationNoticeRuleSeeds,
        products: AutomationProductNotices,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new SeedExampleRules({ rules, orders, seeds, noticeSeeds, products, unitOfWork, contexts, logger: new NestAppLogger('AutomationExamples') }),
      inject: [AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_ORDER_REPOSITORY, AUTOMATION_EXAMPLE_SEEDS, AUTOMATION_NOTICE_RULE_SEEDS, AUTOMATION_PRODUCT_NOTICES, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: FinishNoticeRuleRollout,
      useFactory: (products: AutomationProductList, seed: SeedExampleRules, pending: PendingAutomationRules) => new FinishNoticeRuleRollout({ products, seed, pending }),
      inject: [AUTOMATION_PRODUCT_LIST, SeedExampleRules, AUTOMATION_PENDING_RULES],
    },
    {
      provide: RearmTimeRules,
      useFactory: (rules: AutomationRuleRepository, tickets: AutomationTicketGateway, applications: AutomationTimeRuleApplications) => new RearmTimeRules({ rules, tickets, applications }),
      inject: [AUTOMATION_RULE_REPOSITORY, AUTOMATION_TICKET_GATEWAY, AUTOMATION_TIME_RULE_APPLICATIONS],
    },
  ],
})
export class AutomationEngineModule implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    @Inject(RunEventRules) private readonly eventRules: RunEventRules,
    @Inject(RunTimeRules) private readonly timeRules: RunTimeRules,
    @Inject(RearmTimeRules) private readonly rearm: RearmTimeRules,
    @Inject(AUTOMATION_RULE_REPOSITORY) private readonly rules: AutomationRuleRepository,
    @Inject(SeedExampleRules) private readonly examples: SeedExampleRules,
    @Inject(FinishNoticeRuleRollout) private readonly rollout: FinishNoticeRuleRollout,
  ) {}

  onModuleInit(): void {
    this.registry.register(new AutomationEventRulesHandler(this.eventRules));
    this.registry.register(new AutomationTimeRulesScheduleHandler(this.scheduler, this.rules));
    this.registry.register(new AutomationTimeRulesRearmHandler(this.rearm));
    this.registry.register(new AutomationExamplesHandler(this.examples));
    this.tasks.register(new RunTimeRulesTaskHandler(this.timeRules));
    this.tasks.register(new FinishNoticeRuleRolloutTaskHandler(this.rollout));
  }
}
