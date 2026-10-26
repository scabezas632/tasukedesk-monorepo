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
import type { ProductCustomerNotices } from '../../domain/automation-notice-rules.js';
import type { PendingAutomationRules } from '../../domain/automation-rule.repository.js';
import { FinishNoticeRuleRollout } from '../finish-notice-rule-rollout.js';
import type { AutomationProductList, AutomationProductNotices } from '../ports/automation-product.directory.js';
import { SeedExampleRules } from '../seed-example-rules.js';

const SEEDED = '00000000-0000-7000-8000-0000000000a1';
const FROM_OLD_POD = '00000000-0000-7000-8000-0000000000a2';
const UNREADABLE = '00000000-0000-7000-8000-0000000000a0';
const ACKNOWLEDGED = { customerLanguage: 'es', acknowledgement: { enabled: true, template: 'Recibimos {{ticket.number}}' }, escalationNotice: null } as const;

class FakeProducts implements AutomationProductNotices, AutomationProductList {
  readonly notices = new Map<string, ProductCustomerNotices>([[SEEDED, ACKNOWLEDGED], [FROM_OLD_POD, ACKNOWLEDGED]]);

  customerNoticesOf(productId: string): Promise<Option<ProductCustomerNotices>> {
    const notices = this.notices.get(productId);
    return Promise.resolve(notices === undefined ? None : Some(notices));
  }

  /** The list may name a product whose notices cannot be read (`unreadable`), listed first. */
  readonly unreadable: string[] = [];

  productIds(): Promise<readonly string[]> {
    return Promise.resolve([...this.unreadable, ...this.notices.keys()]);
  }
}

class FakePendingRules implements PendingAutomationRules {
  pending = 2;
  activatePending(): Promise<number> {
    const activated = this.pending;
    this.pending = 0;
    return Promise.resolve(activated);
  }
}

/** ADR-0085 §9, once no process of the previous release can run: the step that finishes the notice rules' rolling update in one organization. */
describe('FinishNoticeRuleRollout', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-25T13:00:00.000Z')), new FakeIdGenerator());
  let rules: InMemoryAutomationRuleRepository;
  let noticeSeeds: InMemoryAutomationNoticeRuleSeeds;
  let exampleSeeds: InMemoryAutomationExampleSeeds;
  let pending: FakePendingRules;
  let products: FakeProducts;
  let seed: SeedExampleRules;
  let finish: FinishNoticeRuleRollout;

  beforeEach(async () => {
    rules = new InMemoryAutomationRuleRepository();
    noticeSeeds = new InMemoryAutomationNoticeRuleSeeds();
    exampleSeeds = new InMemoryAutomationExampleSeeds();
    pending = new FakePendingRules();
    products = new FakeProducts();
    seed = new SeedExampleRules({ rules, orders: new InMemoryAutomationRuleOrderRepository(), seeds: exampleSeeds, noticeSeeds, products, unitOfWork: new InMemoryUnitOfWork(), contexts, logger: new FakeAppLogger() });
    finish = new FinishNoticeRuleRollout({ products, seed, pending });
    // The migration (or the handler of its creation) seeded this one, and its admin deleted every rule since: never recreated.
    await seed.execute({ tenantId: TEST_TENANT_ID, productId: SEEDED });
    for (const rule of await rules.listByProduct(SEEDED)) {
      rule.delete(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await rules.save(rule));
    }
  });

  it('gives a product created on a process of the previous release its pre-created rules and the example, as configured, and never recreates deleted ones', async () => {
    expect(await finish.execute({ tenantId: TEST_TENANT_ID })).toEqual({ products: 2, activated: 2, failed: 0 });
    const reconciled = await rules.listByProduct(FROM_OLD_POD);
    expect(reconciled.map((rule) => [rule.name, rule.enabled])).toEqual(expect.arrayContaining([['Acuse de recibo', true], ['Aviso al derivar', false], ['Cerrar los resueltos tras 4 días', false]]));
    expect(await noticeSeeds.isSeeded(FROM_OLD_POD)).toBe(true);
    expect(await exampleSeeds.isSeeded(FROM_OLD_POD)).toBe(true);
    expect(await rules.listByProduct(SEEDED)).toEqual([]);
  });

  it('activates the rules pending activation, and changes nothing when it runs again', async () => {
    await finish.execute({ tenantId: TEST_TENANT_ID });
    const count = (await rules.listByProduct(FROM_OLD_POD)).length;
    expect(await finish.execute({ tenantId: TEST_TENANT_ID })).toEqual({ products: 2, activated: 0, failed: 0 });
    expect(await rules.listByProduct(FROM_OLD_POD)).toHaveLength(count);
  });

  it('never lets a product it cannot read stop the rest of the organization', async () => {
    products.unreadable.push(UNREADABLE);

    expect(await finish.execute({ tenantId: TEST_TENANT_ID })).toEqual({ products: 3, activated: 2, failed: 0 });

    expect(await noticeSeeds.isSeeded(FROM_OLD_POD)).toBe(true);
    expect(await rules.listByProduct(UNREADABLE)).toEqual([]);
  });

  it('seeds the other products and activates the pending rules when one product fails, and reports it so the step runs again', async () => {
    const failing = { execute: (command: { tenantId: typeof TEST_TENANT_ID; productId: string }) => (command.productId === SEEDED ? Promise.reject(new Error('concurrent order change')) : seed.execute(command)) };
    const step = new FinishNoticeRuleRollout({ products, seed: failing, pending });

    expect(await step.execute({ tenantId: TEST_TENANT_ID })).toEqual({ products: 2, activated: 2, failed: 1 });

    expect(await noticeSeeds.isSeeded(FROM_OLD_POD)).toBe(true);
  });
});
