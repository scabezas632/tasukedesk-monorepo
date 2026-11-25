import { automationsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import { AutomationRule } from '../../../domain/automation-rule.js';
import type { AutomationConditions } from '../../../domain/automation-rule.js';
import { AutomationRuleSchema, AutomationRuleTombstoneSchema } from '../automation-rule.schema.js';
import type { AutomationRuleDoc, AutomationRuleTombstoneDoc } from '../automation-rule.schema.js';
import { MongoAutomationRuleRepository } from '../mongo-automation-rule.repository.js';
import { AutomationCustomFieldRepointing } from '../../../application/automation-custom-field-repointing.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const LOCAL = '00000000-0000-7000-8000-00000000fa01';
const ORG = '00000000-0000-7000-8000-00000000fb01';
const REWRITE = { from: LOCAL, to: ORG, key: 'plan' };

class StopHere extends DomainError {
  readonly code = 'STOP_HERE';
}

describe('AutomationCustomFieldRepointing (ADR-0120 §5 «Unificar»)', () => {
  let db: TestDatabase;
  let rules: Model<AutomationRuleDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAutomationRuleRepository;
  let runner: MongoTransactionRunner;
  let repointing: AutomationCustomFieldRepointing;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'custom-field-unification' } }));

  beforeAll(async () => {
    db = await openTestDatabase();
    rules = db.connection.model<AutomationRuleDoc>('AutomationRule', AutomationRuleSchema);
    const tombstones = db.connection.model<AutomationRuleTombstoneDoc>('AutomationRuleTombstone', AutomationRuleTombstoneSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([rules.init(), tombstones.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(automationsEventSchemas)) schemas.register(type, schema);
    runner = new MongoTransactionRunner(db.connection);
    repository = new MongoAutomationRuleRepository(scoped(rules), new AggregateWriter(runner, outbox, new OutboxMapper(schemas)), scoped(tombstones));
    repointing = new AutomationCustomFieldRepointing(repository);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([rules.deleteMany({}), outbox.deleteMany({})]);
  });

  const aRule = async (conditions: AutomationConditions, productId = PRODUCT): Promise<string> => {
    const rule = expectOk(
      AutomationRule.create({ productId, enabled: true, name: 'Plan pro', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false }, ctx()),
    );
    expectOk(await repository.save(rule));
    return rule.id;
  };
  const conditionsOf = async (id: string) => (await repository.findById(id)).unwrap().conditions;
  const naming = (fieldId: string): AutomationConditions => ({ all: [{ field: 'CUSTOM_FIELD', fieldId, operator: 'IS', value: 'pro' }], any: [] });

  it('repoints the conditions of the product rules that name the field, recording one update each, and leaves the others alone', async () => {
    const named = await aRule(naming(LOCAL));
    const unrelated = await aRule(naming('00000000-0000-7000-8000-00000000fa09'));
    const otherProduct = await aRule(naming(LOCAL), OTHER_PRODUCT);
    await outbox.deleteMany({});
    expect(expectOk(await runner.run(() => repointing.rewriteConditions(PRODUCT, REWRITE, ctx())))).toBe(1);
    expect(await conditionsOf(named)).toEqual(naming(ORG));
    expect(await conditionsOf(unrelated)).toEqual(naming('00000000-0000-7000-8000-00000000fa09'));
    expect(await conditionsOf(otherProduct)).toEqual(naming(LOCAL));
    expect((await outbox.find().lean()).map((row) => [row.type, row.payload])).toEqual([['automations.rule-updated', { ruleId: named, productId: PRODUCT }]]);
  });

  it('is idempotent and rolls back with the unit of work it joins', async () => {
    const named = await aRule(naming(LOCAL));
    const failed = await runner.run(async () => {
      await repointing.rewriteConditions(PRODUCT, REWRITE, ctx());
      return Err(new StopHere('interrupted'));
    });
    expect(failed.isErr()).toBe(true);
    expect(await conditionsOf(named)).toEqual(naming(LOCAL));
    expect(expectOk(await runner.run(() => repointing.rewriteConditions(PRODUCT, REWRITE, ctx())))).toBe(1);
    expect(expectOk(await runner.run(() => repointing.rewriteConditions(PRODUCT, REWRITE, ctx())))).toBe(0);
  });

  it('never repoints a rule of another tenant (ADR-0030)', async () => {
    const named = await aRule(naming(LOCAL));
    expect(expectOk(await inTenant(OTHER_TENANT_ID, () => repointing.rewriteConditions(PRODUCT, REWRITE, ctx())))).toBe(0);
    expect(await conditionsOf(named)).toEqual(naming(LOCAL));
  });
});
