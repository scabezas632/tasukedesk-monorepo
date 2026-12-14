import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { automationsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import { automationProductEraser } from './infrastructure/persistence/automation-product-eraser.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import {
  AUTOMATION_RULE_MODEL,
  AUTOMATION_RULE_ORDER_MODEL,
  AUTOMATION_RULE_TOMBSTONE_MODEL,
  AUTOMATION_RULE_ORDER_REPOSITORY,
  AUTOMATION_PENDING_RULES,
  AUTOMATION_RULE_REPOSITORY,
  AUTOMATION_RULE_RUN_LOG,
  AUTOMATION_RULE_RUN_MODEL,
  AUTOMATION_TICKET_LIMIT_READER,
  AUTOMATION_TICKET_TALLY,
  AUTOMATION_TICKET_TALLY_MODEL,
  AUTOMATION_TIME_RULE_APPLICATION_MODEL,
  AUTOMATION_TIME_RULE_APPLICATIONS,
  AUTOMATION_EXAMPLE_SEED_MODEL,
  AUTOMATION_EXAMPLE_SEEDS,
  AUTOMATION_NOTICE_RULE_SEED_MODEL,
  AUTOMATION_NOTICE_RULE_SEEDS,
} from './automations.tokens.js';
import { AutomationExampleSeedSchema } from './infrastructure/persistence/automation-example-seed.schema.js';
import type { AutomationExampleSeedDoc } from './infrastructure/persistence/automation-example-seed.schema.js';
import { MongoAutomationExampleSeeds } from './infrastructure/persistence/mongo-automation-example-seeds.js';
import { AutomationNoticeRuleSeedSchema } from './infrastructure/persistence/automation-notice-rule-seed.schema.js';
import type { AutomationNoticeRuleSeedDoc } from './infrastructure/persistence/automation-notice-rule-seed.schema.js';
import { MongoAutomationNoticeRuleSeeds } from './infrastructure/persistence/mongo-automation-notice-rule-seeds.js';
import { AutomationPrecreatedNoticeRules } from './infrastructure/automation-precreated-notice-rules.js';
import type { AutomationNoticeRuleSeeds } from './domain/automation-notice-rules.js';
import { AutomationTimeRuleApplicationSchema } from './infrastructure/persistence/automation-time-rule-application.schema.js';
import type { AutomationTimeRuleApplicationDoc } from './infrastructure/persistence/automation-time-rule-application.schema.js';
import { MongoAutomationTimeRuleApplications } from './infrastructure/persistence/mongo-automation-time-rule-applications.js';
import { AutomationRuleRunSchema, AutomationTicketTallySchema } from './infrastructure/persistence/automation-rule-run.schema.js';
import type { AutomationRuleRunDoc, AutomationTicketTallyDoc } from './infrastructure/persistence/automation-rule-run.schema.js';
import { MongoAutomationRuleRunLog, MongoAutomationTicketTally } from './infrastructure/persistence/mongo-automation-rule-runs.js';
import { AutomationTicketLimitReaderAdapter } from './infrastructure/ticketing/automation-ticket-limit.reader.js';
import type { AutomationTicketTally } from './domain/automation-rule-run.js';
import { AutomationRuleNoticeTemplates } from './infrastructure/automation-rule-notice-templates.js';
import type { AutomationRuleRepository } from './domain/automation-rule.repository.js';
import { AUTOMATION_NOTICE_TEMPLATE_DIRECTORY, PRECREATED_NOTICE_RULE_DIRECTORY } from '../ticketing/ticketing.tokens.js';
import { ALIAS_AUTOMATION_RULE_REFERENCES, CUSTOM_FIELD_UNIFICATION_AUTOMATIONS, TOPIC_AUTOMATION_RULE_REFERENCES, WORKFLOW_AUTOMATION_RULES } from '../products/products.tokens.js';
import { AutomationCustomFieldRepointing } from './application/automation-custom-field-repointing.js';
import { AutomationRuleTopicReferences } from './infrastructure/automation-rule-topic-references.js';
import { AutomationRuleWorkflowCheck } from './infrastructure/automation-rule-workflow-check.js';
import { AutomationRuleOrderSchema, AutomationRuleSchema, AutomationRuleTombstoneSchema } from './infrastructure/persistence/automation-rule.schema.js';
import type { AutomationRuleDoc, AutomationRuleOrderDoc, AutomationRuleTombstoneDoc } from './infrastructure/persistence/automation-rule.schema.js';
import { MongoAutomationRuleOrderRepository, MongoAutomationRuleRepository, MongoPendingAutomationRules } from './infrastructure/persistence/mongo-automation-rule.repository.js';

/** Registers the payload contract of every automations event before the dispatcher starts (ADR-0021): an event without one is refused by the outbox mapper. */
@Injectable()
class AutomationEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(automationsEventSchemas)) this.schemas.register(type, schema);
  }
}

/** The automation rules store (ADR-0085): a module of its own, like the other stores, so the engine (a later reader) imports it without a cycle. */
@Module({
  imports: [MongoModule, EventingModule, ProductErasureModule],
  providers: [
    { provide: AUTOMATION_RULE_MODEL, useFactory: (models: TenantModels) => models.model<AutomationRuleDoc>('AutomationRule', AutomationRuleSchema), inject: [TENANT_MODELS] },
    // ADR-0085 §5: what a deleted rule leaves, so the history keeps its name.
    { provide: AUTOMATION_RULE_TOMBSTONE_MODEL, useFactory: (models: TenantModels) => models.model<AutomationRuleTombstoneDoc>('AutomationRuleTombstone', AutomationRuleTombstoneSchema), inject: [TENANT_MODELS] },
    { provide: AUTOMATION_RULE_ORDER_MODEL, useFactory: (models: TenantModels) => models.model<AutomationRuleOrderDoc>('AutomationRuleOrder', AutomationRuleOrderSchema), inject: [TENANT_MODELS] },
    {
      provide: AUTOMATION_RULE_REPOSITORY,
      useFactory: (model: Model<AutomationRuleDoc>, writer: AggregateWriter, tenants: TenantContext, tombstones: Model<AutomationRuleTombstoneDoc>) =>
        new MongoAutomationRuleRepository(new TenantScopedCollection(model, tenants), writer, new TenantScopedCollection(tombstones, tenants)),
      inject: [AUTOMATION_RULE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, AUTOMATION_RULE_TOMBSTONE_MODEL],
    },
    // ADR-0085 §9: the migrated notice rules pending activation, which the post-rollout step makes plain enabled.
    {
      provide: AUTOMATION_PENDING_RULES,
      useFactory: (model: Model<AutomationRuleDoc>, tenants: TenantContext) => new MongoPendingAutomationRules(new TenantScopedCollection(model, tenants)),
      inject: [AUTOMATION_RULE_MODEL, TENANT_CONTEXT],
    },
    {
      provide: AUTOMATION_RULE_ORDER_REPOSITORY,
      useFactory: (model: Model<AutomationRuleOrderDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoAutomationRuleOrderRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [AUTOMATION_RULE_ORDER_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0085 §4, §7: the history of each rule and the automatic changes of each ticket.
    { provide: AUTOMATION_RULE_RUN_MODEL, useFactory: (models: TenantModels) => models.model<AutomationRuleRunDoc>('AutomationRuleRun', AutomationRuleRunSchema), inject: [TENANT_MODELS] },
    { provide: AUTOMATION_TICKET_TALLY_MODEL, useFactory: (models: TenantModels) => models.model<AutomationTicketTallyDoc>('AutomationTicketTally', AutomationTicketTallySchema), inject: [TENANT_MODELS] },
    {
      provide: AUTOMATION_RULE_RUN_LOG,
      useFactory: (model: Model<AutomationRuleRunDoc>, tenants: TenantContext) => new MongoAutomationRuleRunLog(new TenantScopedCollection(model, tenants)),
      inject: [AUTOMATION_RULE_RUN_MODEL, TENANT_CONTEXT],
    },
    {
      provide: AUTOMATION_TICKET_TALLY,
      useFactory: (model: Model<AutomationTicketTallyDoc>, tenants: TenantContext) => new MongoAutomationTicketTally(new TenantScopedCollection(model, tenants)),
      inject: [AUTOMATION_TICKET_TALLY_MODEL, TENANT_CONTEXT],
    },
    {
      provide: AUTOMATION_TICKET_LIMIT_READER,
      useFactory: (tally: AutomationTicketTally) => new AutomationTicketLimitReaderAdapter(tally),
      inject: [AUTOMATION_TICKET_TALLY],
    },
    // ADR-0085 §4, «sin repetirse»: the tickets each rule by time applied to.
    { provide: AUTOMATION_TIME_RULE_APPLICATION_MODEL, useFactory: (models: TenantModels) => models.model<AutomationTimeRuleApplicationDoc>('AutomationTimeRuleApplication', AutomationTimeRuleApplicationSchema), inject: [TENANT_MODELS] },
    {
      provide: AUTOMATION_TIME_RULE_APPLICATIONS,
      useFactory: (model: Model<AutomationTimeRuleApplicationDoc>, tenants: TenantContext) => new MongoAutomationTimeRuleApplications(new TenantScopedCollection(model, tenants)),
      inject: [AUTOMATION_TIME_RULE_APPLICATION_MODEL, TENANT_CONTEXT],
    },
    // ADR-0085 §8: the products that got their example rules.
    { provide: AUTOMATION_EXAMPLE_SEED_MODEL, useFactory: (models: TenantModels) => models.model<AutomationExampleSeedDoc>('AutomationExampleSeed', AutomationExampleSeedSchema), inject: [TENANT_MODELS] },
    {
      provide: AUTOMATION_EXAMPLE_SEEDS,
      useFactory: (model: Model<AutomationExampleSeedDoc>, tenants: TenantContext) => new MongoAutomationExampleSeeds(new TenantScopedCollection(model, tenants)),
      inject: [AUTOMATION_EXAMPLE_SEED_MODEL, TENANT_CONTEXT],
    },
    // ADR-0085 §9: the products that got their pre-created notice rules.
    { provide: AUTOMATION_NOTICE_RULE_SEED_MODEL, useFactory: (models: TenantModels) => models.model<AutomationNoticeRuleSeedDoc>('AutomationNoticeRuleSeed', AutomationNoticeRuleSeedSchema), inject: [TENANT_MODELS] },
    {
      provide: AUTOMATION_NOTICE_RULE_SEEDS,
      useFactory: (model: Model<AutomationNoticeRuleSeedDoc>, tenants: TenantContext) => new MongoAutomationNoticeRuleSeeds(new TenantScopedCollection(model, tenants)),
      inject: [AUTOMATION_NOTICE_RULE_SEED_MODEL, TENANT_CONTEXT],
    },
    // ADR-0085 §3: ticketing reads the template of a rule's customer notice when it runs.
    { provide: AUTOMATION_NOTICE_TEMPLATE_DIRECTORY, useFactory: (rules: AutomationRuleRepository) => new AutomationRuleNoticeTemplates(rules), inject: [AUTOMATION_RULE_REPOSITORY] },
    // ADR-0085 §9: ticketing tells an old notice from the notice of the rule that replaced it.
    { provide: PRECREATED_NOTICE_RULE_DIRECTORY, useFactory: (seeds: AutomationNoticeRuleSeeds) => new AutomationPrecreatedNoticeRules(seeds), inject: [AUTOMATION_NOTICE_RULE_SEEDS] },
    // ADR-0115 §2: what products asks of the rules when a topic is deleted (the rules that name it, and their cleanup).
    { provide: TOPIC_AUTOMATION_RULE_REFERENCES, useFactory: (rules: AutomationRuleRepository) => new AutomationRuleTopicReferences(rules), inject: [AUTOMATION_RULE_REPOSITORY] },
    { provide: ALIAS_AUTOMATION_RULE_REFERENCES, useExisting: TOPIC_AUTOMATION_RULE_REFERENCES },
    // ADR-0144 §5: what products asks of the rules before a version of the flow is published (the ones that would stop changing the status).
    { provide: WORKFLOW_AUTOMATION_RULES, useFactory: (rules: AutomationRuleRepository) => new AutomationRuleWorkflowCheck(rules), inject: [AUTOMATION_RULE_REPOSITORY] },
    // ADR-0120 §5: a unification repoints the CUSTOM_FIELD conditions of the product's rules to the organization field.
    { provide: CUSTOM_FIELD_UNIFICATION_AUTOMATIONS, useFactory: (rules: AutomationRuleRepository) => new AutomationCustomFieldRepointing(rules), inject: [AUTOMATION_RULE_REPOSITORY] },
    AutomationEventRegistration,
    // ADR-0115 §3: what a deleted product takes with it here (its rules and everything kept for them).
    productEraserRegistration(
      'automations',
      (tenants: TenantContext, rules: Model<object>, orders: Model<object>, tombstones: Model<object>, runs: Model<object>, tallies: Model<object>, timeRuleApplications: Model<object>, exampleSeeds: Model<object>, noticeRuleSeeds: Model<object>) => {
        return automationProductEraser({
          rules: new TenantScopedCollection(rules, tenants),
          orders: new TenantScopedCollection(orders, tenants),
          tombstones: new TenantScopedCollection(tombstones, tenants),
          runs: new TenantScopedCollection(runs, tenants),
          tallies: new TenantScopedCollection(tallies, tenants),
          timeRuleApplications: new TenantScopedCollection(timeRuleApplications, tenants),
          exampleSeeds: new TenantScopedCollection(exampleSeeds, tenants),
          noticeRuleSeeds: new TenantScopedCollection(noticeRuleSeeds, tenants),
        });
      },
      [TENANT_CONTEXT, AUTOMATION_RULE_MODEL, AUTOMATION_RULE_ORDER_MODEL, AUTOMATION_RULE_TOMBSTONE_MODEL, AUTOMATION_RULE_RUN_MODEL, AUTOMATION_TICKET_TALLY_MODEL, AUTOMATION_TIME_RULE_APPLICATION_MODEL, AUTOMATION_EXAMPLE_SEED_MODEL, AUTOMATION_NOTICE_RULE_SEED_MODEL],
    ),
  ],
  exports: [AUTOMATION_PENDING_RULES, AUTOMATION_RULE_REPOSITORY, AUTOMATION_RULE_ORDER_REPOSITORY, AUTOMATION_RULE_RUN_LOG, AUTOMATION_TICKET_TALLY, AUTOMATION_TICKET_LIMIT_READER, AUTOMATION_TIME_RULE_APPLICATIONS, AUTOMATION_EXAMPLE_SEEDS, AUTOMATION_NOTICE_RULE_SEEDS, AUTOMATION_NOTICE_TEMPLATE_DIRECTORY, PRECREATED_NOTICE_RULE_DIRECTORY, TOPIC_AUTOMATION_RULE_REFERENCES, ALIAS_AUTOMATION_RULE_REFERENCES, WORKFLOW_AUTOMATION_RULES, CUSTOM_FIELD_UNIFICATION_AUTOMATIONS],
})
export class AutomationRuleStoreModule {}
