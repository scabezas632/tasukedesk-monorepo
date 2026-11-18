import { automationsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationRuleDefinition } from '../../domain/automation-rule.js';
import { AutomationRuleTopicReferences } from '../automation-rule-topic-references.js';
import { AutomationRuleSchema, AutomationRuleTombstoneSchema } from '../persistence/automation-rule.schema.js';
import type { AutomationRuleDoc, AutomationRuleTombstoneDoc } from '../persistence/automation-rule.schema.js';
import { MongoAutomationRuleRepository } from '../persistence/mongo-automation-rule.repository.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const ALIAS = '00000000-0000-7000-8000-0000000000a7';
const OTHER_ALIAS = '00000000-0000-7000-8000-0000000000a8';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

/** ADR-0115 §2: the automation rules that name a topic, for the usages, and their cleanup (and pause) when the topic is deleted. */
describe('AutomationRuleTopicReferences (what DeleteTopic and GetTopicUsages ask of automations)', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  let rulesModel: Model<AutomationRuleDoc>;
  let repository: MongoAutomationRuleRepository;
  let references: AutomationRuleTopicReferences;

  beforeAll(async () => {
    db = await openTestDatabase();
    rulesModel = db.connection.model<AutomationRuleDoc>('AutomationRule', AutomationRuleSchema);
    const tombstones = db.connection.model<AutomationRuleTombstoneDoc>('AutomationRuleTombstone', AutomationRuleTombstoneSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([rulesModel.init(), tombstones.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(automationsEventSchemas)) schemas.register(type, schema);
    repository = new MongoAutomationRuleRepository(scoped(rulesModel), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)), scoped(tombstones));
    references = new AutomationRuleTopicReferences(repository);
  });
  beforeEach(async () => {
    await Promise.all([rulesModel.deleteMany({}), outbox.deleteMany({})]);
  });
  afterAll(async () => {
    await db.close();
  });

  const rule = async (name: string, parts: Pick<AutomationRuleDefinition, 'conditions' | 'actions'>, productId = PRODUCT, enabled = true): Promise<string> => {
    const created = expectOk(AutomationRule.create({ productId, enabled, name, trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, stopProcessing: false, ...parts }, ctx()));
    expectOk(await repository.save(created));
    return created.id;
  };
  const stored = async (id: string) => (await repository.findById(id)).unwrap().toSnapshot();
  const none = { all: [], any: [] };

  it('lists the rules of the product that name the topic, enabled or not, and where they name it', async () => {
    const byCondition = await rule('Por condición', { conditions: { all: [], any: [{ field: 'TOPIC', operator: 'IS_NOT', value: TOPIC }] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const byAction = await rule('Por acción', { conditions: none, actions: [{ type: 'SET_TOPIC', topicId: TOPIC }] }, PRODUCT, false);
    await rule('Otro tema', { conditions: none, actions: [{ type: 'SET_TOPIC', topicId: OTHER_TOPIC }] });
    await rule('Otro producto', { conditions: none, actions: [{ type: 'SET_TOPIC', topicId: TOPIC }] }, OTHER_PRODUCT);
    const listed = await references.listNaming(PRODUCT, TOPIC.toUpperCase());
    expect([...listed].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { id: byAction, name: 'Por acción', enabled: false, byCondition: false, byAction: true },
      { id: byCondition, name: 'Por condición', enabled: true, byCondition: true, byAction: false },
    ]);
    expect(await references.listNaming(PRODUCT, 'billing')).toEqual([]);
  });

  it('removes the conditions and actions on the topic and pauses each rule that named it, with its events; the rest stay as they were', async () => {
    const both = await rule('Ambas', { conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: TOPIC }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] }, actions: [{ type: 'SET_TOPIC', topicId: TOPIC }, { type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const onlyAction = await rule('Solo acción', { conditions: none, actions: [{ type: 'SET_TOPIC', topicId: TOPIC }] });
    const other = await rule('Otro tema', { conditions: none, actions: [{ type: 'SET_TOPIC', topicId: OTHER_TOPIC }] });
    await outbox.deleteMany({});
    expectOk(await references.forget(PRODUCT, TOPIC, ctx()));
    expect(await stored(both)).toMatchObject({ enabled: false, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    expect(await stored(onlyAction)).toMatchObject({ enabled: false, conditions: none, actions: [] }); // stored as it is, paused: an edit must give it an action again
    expect(await stored(other)).toMatchObject({ enabled: true, actions: [{ type: 'SET_TOPIC', topicId: OTHER_TOPIC }] });
    const written = await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean();
    expect(written.map((row) => [row.type, (row.payload as { ruleId: string }).ruleId]).sort()).toEqual(
      [['automations.rule-disabled', both], ['automations.rule-disabled', onlyAction], ['automations.rule-updated', both], ['automations.rule-updated', onlyAction]].sort(),
    );
  });
  // ADR-0116 §14: a removed alias leaves the rules of its product that name it, which are paused, as a deleted topic does.
  it('lists the rules of the product that name any of the aliases, once each, and removes those conditions pausing each rule, with its events', async () => {
    const both = await rule('Ambos alias', { conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: ALIAS }], any: [{ field: 'ALIAS', operator: 'IS_NOT', value: OTHER_ALIAS }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const one = await rule('Un alias', { conditions: { all: [], any: [{ field: 'ALIAS', operator: 'IS', value: OTHER_ALIAS }] }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] }, PRODUCT, false);
    const other = await rule('Otro producto', { conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: ALIAS }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] }, OTHER_PRODUCT);
    const listed = await references.listNamingAliases(PRODUCT, [ALIAS.toUpperCase(), OTHER_ALIAS, 'not-an-id']);
    expect([...listed].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { id: both, name: 'Ambos alias', enabled: true },
      { id: one, name: 'Un alias', enabled: false },
    ]);
    expect(await references.listNamingAliases(PRODUCT, [])).toEqual([]);
    await outbox.deleteMany({});
    expectOk(await references.forgetAliases(PRODUCT, [ALIAS, OTHER_ALIAS.toUpperCase()], ctx()));
    expect(await stored(both)).toMatchObject({ enabled: false, conditions: { all: [], any: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }] } });
    expect(await stored(one)).toMatchObject({ enabled: false, conditions: none });
    expect(await stored(other)).toMatchObject({ enabled: true, conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: ALIAS }], any: [] } }); // reloaded: the alias id survives storage
    const written = await outbox.find().lean();
    expect(written.map((row) => [row.type, (row.payload as { ruleId: string }).ruleId]).sort()).toEqual(
      [['automations.rule-disabled', both], ['automations.rule-updated', both], ['automations.rule-updated', one]].sort(),
    );
  });
});
