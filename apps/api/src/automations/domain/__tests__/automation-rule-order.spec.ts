import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AutomationRuleOrderMismatchError } from '../automation-rule.errors.js';
import { AUTOMATION_RULES_REORDERED, AutomationRuleOrder } from '../automation-rule-order.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const R1 = '00000000-0000-7000-8000-000000000101';
const R2 = '00000000-0000-7000-8000-000000000102';
const R3 = '00000000-0000-7000-8000-000000000103';

const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: R1, tenantAdmin: false, memberships: [], teamIds: [] } });
const order = (ruleIds: string[] = [R1, R2, R3]): AutomationRuleOrder => AutomationRuleOrder.fromSnapshot({ productId: PRODUCT, version: 4, ruleIds });

describe('AutomationRuleOrder (ADR-0085 §4, §7: the ordered list of a product\'s rules)', () => {
  it('starts empty and new for a product that has no rules yet; its id is the product\'s', () => {
    const empty = AutomationRuleOrder.empty(PRODUCT.toUpperCase());
    expect([empty.id, empty.version, empty.ruleIds]).toEqual([PRODUCT, 0, []]);
  });

  it('puts a new rule last, once, and takes a removed one out', () => {
    const list = AutomationRuleOrder.empty(PRODUCT);
    list.append(R1);
    list.append(R2);
    list.append(R1);
    expect(list.ruleIds).toEqual([R1, R2]);
    list.remove(R1);
    list.remove(R3);
    expect(list.ruleIds).toEqual([R2]);
  });

  it('puts pre-created rules first, in their order, and leaves one it already holds where it is (ADR-0085 §9)', () => {
    const list = order([R2]);
    list.prepend([R1.toUpperCase(), R3, R2]);
    expect(list.ruleIds).toEqual([R1, R3, R2]);
    list.prepend([R2, R3]);
    expect(list.ruleIds).toEqual([R1, R3, R2]);
  });

  it('puts later pre-created rules right after the last earlier one it holds, or first when it holds none (ADR-0095 sections 6 and 10)', () => {
    const R4 = '00000000-0000-7000-8000-000000000104';
    const list = order([R1, R2, R3]);
    list.insertAfter([R1, R2.toUpperCase()], [R4]);
    expect(list.ruleIds).toEqual([R1, R2, R4, R3]);
    list.insertAfter([R1], [R4]);
    expect(list.ruleIds).toEqual([R1, R2, R4, R3]); // held already: stays
    const none = order([R3]);
    none.insertAfter([R1, R2], [R4, R1]);
    expect(none.ruleIds).toEqual([R4, R1, R3]);
  });

  // Ids are canonical inside (`canonicalUuid`): any letter case of a rule's id is the same rule, so an entry never outlives its rule.
  it('keeps every rule id canonical, whatever letter case it is appended, removed or stored in', () => {
    const list = AutomationRuleOrder.empty(PRODUCT);
    list.append(R1.toUpperCase());
    list.append(R1);
    list.append(R2);
    expect(list.ruleIds).toEqual([R1, R2]);
    list.remove(R1.toUpperCase());
    expect(list.ruleIds).toEqual([R2]);
    const stored = AutomationRuleOrder.fromSnapshot({ productId: PRODUCT.toUpperCase(), version: 1, ruleIds: [R3.toUpperCase()] });
    expect([stored.id, stored.ruleIds, stored.positionOf(R3)]).toEqual([PRODUCT, [R3], 0]);
  });

  it('tells the position of a rule from the first one, and none for a rule it does not hold', () => {
    expect([order().positionOf(R1), order().positionOf(R3), order().positionOf('00000000-0000-7000-8000-0000000001ff')]).toEqual([0, 2, undefined]);
  });

  it('reorders by the whole list, in any letter case, and announces it with the product only', () => {
    const list = order();
    expectOk(list.reorder([R3, R1.toUpperCase(), R2], ctx()));
    expect(list.ruleIds).toEqual([R3, R1, R2]);
    expect(list.pullEvents().map((event) => [event.type, event.payload])).toEqual([[AUTOMATION_RULES_REORDERED, { productId: PRODUCT }]]);
  });

  it('changes nothing and announces nothing when the order is the same', () => {
    const list = order();
    expectOk(list.reorder([R1, R2, R3], ctx()));
    expect(list.pullEvents()).toEqual([]);
  });

  it.each([
    ['a rule missing', [R1, R2]],
    ['a rule it does not hold', [R1, R2, R3, '00000000-0000-7000-8000-0000000001ff']],
    ['a rule twice', [R1, R1, R2, R3]],
    ['a rule twice in place of another', [R1, R1, R2]],
    ['a value that is not an id', [R1, R2, 'r3']],
  ])('refuses a list with %s and keeps its order', (_, ruleIds) => {
    const list = order();
    expectErr(list.reorder(ruleIds, ctx()), AutomationRuleOrderMismatchError);
    expect(list.ruleIds).toEqual([R1, R2, R3]);
    expect(list.pullEvents()).toEqual([]);
  });
});
