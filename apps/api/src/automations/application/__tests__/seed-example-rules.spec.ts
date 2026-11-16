import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationExampleSeeds, InMemoryAutomationNoticeRuleSeeds, InMemoryAutomationRuleOrderRepository, InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { DEFAULT_MOVE_NOTICE_TEMPLATES, DEFAULT_SPLIT_NOTICE_TEMPLATES } from '../../domain/automation-notice-rules.js';
import type { ProductCustomerNotices } from '../../domain/automation-notice-rules.js';
import type { AutomationProductNotices } from '../ports/automation-product.directory.js';
import { AutomationRuleOrder } from '../../domain/automation-rule-order.js';
import { AUTO_CLOSE_SOLVED_EXAMPLE } from '../../domain/automation-rule-examples.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import { SeedExampleRules } from '../seed-example-rules.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const NOW = new Date('2026-10-25T12:00:00.000Z');

/** The customer notices of the products as the test configures them; a product it does not know has none. */
class FakeProductNotices implements AutomationProductNotices {
  readonly notices = new Map<string, ProductCustomerNotices>([[PRODUCT, { customerLanguage: 'es', acknowledgement: null, escalationNotice: null }]]);

  customerNoticesOf(productId: string): Promise<Option<ProductCustomerNotices>> {
    const notices = this.notices.get(productId);
    return Promise.resolve(notices === undefined ? None : Some(notices));
  }
}

describe('SeedExampleRules (ADR-0085 §8: every product gets the auto-close example, disabled)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
  let rules: InMemoryAutomationRuleRepository;
  let orders: InMemoryAutomationRuleOrderRepository;
  let seeds: InMemoryAutomationExampleSeeds;
  let noticeSeeds: InMemoryAutomationNoticeRuleSeeds;
  let products: FakeProductNotices;
  let logger: FakeAppLogger;
  let seed: SeedExampleRules;

  const seedProduct = () => seed.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT.toUpperCase() });

  beforeEach(() => {
    rules = new InMemoryAutomationRuleRepository();
    orders = new InMemoryAutomationRuleOrderRepository();
    seeds = new InMemoryAutomationExampleSeeds();
    noticeSeeds = new InMemoryAutomationNoticeRuleSeeds();
    products = new FakeProductNotices();
    logger = new FakeAppLogger();
    seed = new SeedExampleRules({ rules, orders, seeds, noticeSeeds, products, unitOfWork: new InMemoryUnitOfWork(), contexts, logger });
  });

  const productChangeRules = async () => {
    const all = await rules.listByProduct(PRODUCT);
    return { moveNotice: all.find((rule) => rule.name === 'Aviso al mover'), splitNotice: all.find((rule) => rule.name === 'Aviso al dividir') };
  };
  const exampleOf = async () => (await rules.listByProduct(PRODUCT)).find((rule) => rule.name === AUTO_CLOSE_SOLVED_EXAMPLE.name);

  it('creates the example, disabled, last in the product\'s list, as the system, and marks the product', async () => {
    const other = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, ...AUTO_CLOSE_SOLVED_EXAMPLE, name: 'Del admin' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await rules.save(other));
    const order = AutomationRuleOrder.empty(PRODUCT);
    order.append(other.id);
    expectOk(await orders.save(order));

    await seedProduct();

    const example = await exampleOf();
    expect(example?.toSnapshot()).toMatchObject({ productId: PRODUCT, enabled: false, ...AUTO_CLOSE_SOLVED_EXAMPLE, createdAt: NOW });
    expect(example?.name).toBe('Cerrar los resueltos tras 4 días');
    expect(example?.trigger).toEqual({ type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } });
    expect(example?.actions).toEqual([{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }]); // closes without writing to the customer (§8)
    expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds.slice(-2)).toEqual([other.id, example?.id]);
    const created = rules.outbox.filter((event) => event.type === 'automations.rule-created' && event.aggregateId === example?.id);
    expect(created.map((event) => event.actor.type)).toEqual(['SYSTEM']);
    expect(await seeds.isSeeded(PRODUCT)).toBe(true);
  });

  it('seeds a product once: again, nothing changes', async () => {
    await seedProduct();
    await seedProduct();
    expect(await rules.listByProduct(PRODUCT)).toHaveLength(5);
    expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toHaveLength(5);
  });

  it('never seeds again a product whose admin deleted the example', async () => {
    await seedProduct();
    const example = await exampleOf();
    example?.delete(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    expectOk(await rules.save(example as AutomationRule));
    await seedProduct();
    expect(await exampleOf()).toBeUndefined();
  });

  it('skips a product it cannot read: completes, writes nothing and marks nothing, so a redelivered event never fails forever', async () => {
    products.notices.delete(PRODUCT);

    await expect(seedProduct()).resolves.toBeUndefined();

    expect(await rules.listByProduct(PRODUCT)).toEqual([]);
    expect((await orders.findByProduct(PRODUCT)).isNone()).toBe(true);
    expect(await seeds.isSeeded(PRODUCT)).toBe(false);
    expect(await noticeSeeds.isSeeded(PRODUCT)).toBe(false);
    expect(logger.warnings).toEqual([{ event: 'automation_seed_product_not_found', fields: { productId: PRODUCT } }]);
  });

  describe('the pre-created notice rules (ADR-0085 §9)', () => {
    const noticeRules = async () => {
      const all = await rules.listByProduct(PRODUCT);
      return { acknowledgement: all.find((rule) => rule.name === 'Acuse de recibo'), escalationNotice: all.find((rule) => rule.name === 'Aviso al derivar') };
    };

    it('gives a new product the acknowledgement and the escalation notice FIRST in its list, before the example, as the system, and marks it', async () => {
      await seedProduct();

      const { acknowledgement, escalationNotice } = await noticeRules();
      const example = await exampleOf();
      const { moveNotice, splitNotice } = await productChangeRules();
      expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([acknowledgement?.id, escalationNotice?.id, moveNotice?.id, splitNotice?.id, example?.id]);
      expect(acknowledgement?.trigger).toEqual({ type: 'EVENT', event: 'TICKET_CREATED' });
      expect(acknowledgement?.conditions).toEqual({ all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' }], any: [] });
      expect(escalationNotice?.trigger).toEqual({ type: 'EVENT', event: 'ESCALATION_CREATED' });
      const created = rules.outbox.filter((event) => event.type === 'automations.rule-created' && [acknowledgement?.id, escalationNotice?.id].includes(event.aggregateId));
      expect(created.map((event) => event.actor.type)).toEqual(['SYSTEM', 'SYSTEM']);
      expect(await noticeSeeds.seededRulesOf(PRODUCT)).toEqual({ acknowledgementRuleId: acknowledgement?.id, escalationNoticeRuleId: escalationNotice?.id });
    });

    it('takes the switch and the text the product has configured', async () => {
      products.notices.set(PRODUCT, { customerLanguage: 'en', acknowledgement: { enabled: true, template: 'Got it: {{ticket.number}}' }, escalationNotice: { enabled: false, template: 'Escalated {{ticket.number}}' } });

      await seedProduct();

      const { acknowledgement, escalationNotice } = await noticeRules();
      expect(acknowledgement?.enabled).toBe(true);
      expect(acknowledgement?.actions).toEqual([{ type: 'SEND_CUSTOMER_NOTICE', template: 'Got it: {{ticket.number}}' }]);
      expect(escalationNotice?.enabled).toBe(false);
      expect(escalationNotice?.actions).toEqual([{ type: 'SEND_CUSTOMER_NOTICE', template: 'Escalated {{ticket.number}}' }]);
    });

    it('puts them before the rules the product already has', async () => {
      const other = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, ...AUTO_CLOSE_SOLVED_EXAMPLE, name: 'Del admin' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
      expectOk(await rules.save(other));
      const order = AutomationRuleOrder.empty(PRODUCT);
      order.append(other.id);
      expectOk(await orders.save(order));

      await seedProduct();

      const { acknowledgement, escalationNotice } = await noticeRules();
      const { moveNotice, splitNotice } = await productChangeRules();
      expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds.slice(0, 5)).toEqual([acknowledgement?.id, escalationNotice?.id, moveNotice?.id, splitNotice?.id, other.id]);
    });

    it('never seeds them again, even after the admin deleted one', async () => {
      await seedProduct();
      const { acknowledgement } = await noticeRules();
      acknowledgement?.delete(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await rules.save(acknowledgement as AutomationRule));

      await seedProduct();

      expect((await noticeRules()).acknowledgement).toBeUndefined();
      expect((await rules.listByProduct(PRODUCT)).filter((rule) => rule.name === 'Aviso al derivar')).toHaveLength(1);
    });

    it('seeds only the notice rules of a product that already got its example', async () => {
      expectOk(await orders.save(AutomationRuleOrder.empty(PRODUCT)));
      await seeds.markSeeded(PRODUCT, '00000000-0000-7000-8000-0000000000ee', NOW);

      await seedProduct();

      expect((await rules.listByProduct(PRODUCT)).map((rule) => rule.name).sort()).toEqual(['Acuse de recibo', 'Aviso al derivar', 'Aviso al dividir', 'Aviso al mover']);
    });
  });

  describe('the pre-created notices of a move and of a split into another product (ADR-0095 sections 6 and 10)', () => {
    const ACK = '00000000-0000-7000-8000-0000000000e1';
    const ESC = '00000000-0000-7000-8000-0000000000e2';
    const ADMIN = '00000000-0000-7000-8000-0000000000e3';
    /** A product an earlier release seeded: its two notice rules and the example are marked, and its list holds what the test puts there. */
    const seededBefore = async (ruleIds: string[]) => {
      const order = AutomationRuleOrder.empty(PRODUCT);
      for (const id of ruleIds) order.append(id);
      expectOk(await orders.save(order));
      await noticeSeeds.markSeeded(PRODUCT, { acknowledgementRuleId: ACK, escalationNoticeRuleId: ESC }, NOW);
      await seeds.markSeeded(PRODUCT, '00000000-0000-7000-8000-0000000000ee', NOW);
    };

    it('gives a new product both rules ON, with the suggested texts in its customer\'s language, and marks them', async () => {
      products.notices.set(PRODUCT, { customerLanguage: 'en', acknowledgement: null, escalationNotice: null });
      await seedProduct();
      const { moveNotice, splitNotice } = await productChangeRules();
      expect(moveNotice?.toSnapshot()).toMatchObject({ enabled: true, trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_MOVE' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_MOVE_NOTICE_TEMPLATES.en }] });
      expect(splitNotice?.toSnapshot()).toMatchObject({ enabled: true, trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_SPLIT_NOTICE_TEMPLATES.en }] });
      expect(await noticeSeeds.hasProductChangeRules(PRODUCT)).toBe(true);
    });

    it('catches up a product seeded before them: both rules right after its escalation notice, nothing else added', async () => {
      await seededBefore([ACK, ESC, ADMIN]);
      await seedProduct();
      const { moveNotice, splitNotice } = await productChangeRules();
      expect((await rules.listByProduct(PRODUCT)).map((rule) => rule.name).sort()).toEqual(['Aviso al dividir', 'Aviso al mover']);
      expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([ACK, ESC, moveNotice?.id, splitNotice?.id, ADMIN]);
      expect(await noticeSeeds.seededRulesOf(PRODUCT)).toEqual({ acknowledgementRuleId: ACK, escalationNoticeRuleId: ESC });
    });

    it('puts them first for a product whose admin deleted both earlier notice rules, and never seeds them again once deleted', async () => {
      await seededBefore([ADMIN]);
      await seedProduct();
      const { moveNotice, splitNotice } = await productChangeRules();
      expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([moveNotice?.id, splitNotice?.id, ADMIN]);
      moveNotice?.delete(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await rules.save(moveNotice as AutomationRule));
      await seedProduct();
      expect((await productChangeRules()).moveNotice).toBeUndefined();
      expect(await rules.listByProduct(PRODUCT)).toHaveLength(1);
    });
  });
});
