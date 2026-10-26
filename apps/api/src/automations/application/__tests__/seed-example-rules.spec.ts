import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationExampleSeeds, InMemoryAutomationRuleOrderRepository, InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AutomationRuleOrder } from '../../domain/automation-rule-order.js';
import { AUTO_CLOSE_SOLVED_EXAMPLE } from '../../domain/automation-rule-examples.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import { SeedExampleRules } from '../seed-example-rules.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const NOW = new Date('2026-10-25T12:00:00.000Z');

describe('SeedExampleRules (ADR-0085 §8: every product gets the auto-close example, disabled)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
  let rules: InMemoryAutomationRuleRepository;
  let orders: InMemoryAutomationRuleOrderRepository;
  let seeds: InMemoryAutomationExampleSeeds;
  let seed: SeedExampleRules;

  const seedProduct = () => seed.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT.toUpperCase() });

  beforeEach(() => {
    rules = new InMemoryAutomationRuleRepository();
    orders = new InMemoryAutomationRuleOrderRepository();
    seeds = new InMemoryAutomationExampleSeeds();
    seed = new SeedExampleRules({ rules, orders, seeds, unitOfWork: new InMemoryUnitOfWork(), contexts });
  });

  it('creates the example, disabled, last in the product\'s list, as the system, and marks the product', async () => {
    const other = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, ...AUTO_CLOSE_SOLVED_EXAMPLE, name: 'Del admin' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await rules.save(other));
    const order = AutomationRuleOrder.empty(PRODUCT);
    order.append(other.id);
    expectOk(await orders.save(order));

    await seedProduct();

    const [example] = (await rules.listByProduct(PRODUCT)).filter((rule) => rule.id !== other.id);
    expect(example?.toSnapshot()).toMatchObject({ productId: PRODUCT, enabled: false, ...AUTO_CLOSE_SOLVED_EXAMPLE, createdAt: NOW });
    expect(example?.name).toBe('Cerrar los resueltos tras 4 días');
    expect(example?.trigger).toEqual({ type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } });
    expect(example?.actions).toEqual([{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }]); // closes without writing to the customer (§8)
    expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([other.id, example?.id]);
    const created = rules.outbox.filter((event) => event.type === 'automations.rule-created' && event.aggregateId === example?.id);
    expect(created.map((event) => event.actor.type)).toEqual(['SYSTEM']);
    expect(await seeds.isSeeded(PRODUCT)).toBe(true);
  });

  it('seeds a product once: again, nothing changes', async () => {
    await seedProduct();
    await seedProduct();
    expect(await rules.listByProduct(PRODUCT)).toHaveLength(1);
    expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toHaveLength(1);
  });

  it('never seeds again a product whose admin deleted the example', async () => {
    await seedProduct();
    const [example] = await rules.listByProduct(PRODUCT);
    example?.delete(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    expectOk(await rules.save(example as AutomationRule));
    await seedProduct();
    expect(await rules.listByProduct(PRODUCT)).toEqual([]);
  });
});
