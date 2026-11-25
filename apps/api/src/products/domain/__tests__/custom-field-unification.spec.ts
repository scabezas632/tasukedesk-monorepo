import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CustomFieldUnification } from '../custom-field-unification.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const LOCAL = '00000000-0000-7000-8000-00000000fa01';
const ORG = '00000000-0000-7000-8000-00000000fb01';
const clock = new FakeClock(new Date('2026-11-24T10:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const started = () => CustomFieldUnification.start({ productId: PRODUCT, localFieldId: LOCAL, organizationFieldId: ORG, key: 'Plan', tickets: 120 }, ctx());

describe('CustomFieldUnification (ADR-0120 §5 «Unificar», §6)', () => {
  it('starts running at the tickets step, recording its start with ids, the key and how many tickets held the field', () => {
    const unification = started();
    expect(unification.toSnapshot()).toMatchObject({
      productId: PRODUCT,
      localFieldId: LOCAL,
      organizationFieldId: ORG,
      key: 'Plan',
      status: 'RUNNING',
      step: 'TICKETS',
      ticketsAtStart: 120,
      rewritten: { tickets: 0, topicRules: 0, conditions: 0, automationRules: 0 },
      startedAt: clock.now(),
      completedAt: null,
    });
    expect(unification.peekEvents().map((e) => [e.type, e.payload])).toEqual([
      ['products.organization-custom-field-unification-started', { unificationId: unification.id, productId: PRODUCT, localFieldId: LOCAL, fieldId: ORG, key: 'Plan', tickets: 120 }],
    ]);
  });

  it('adds the tickets of each batch, records nothing for them, then switches to the final pass with what the switch rewrote', () => {
    const unification = started();
    unification.pullEvents();
    unification.recordTickets(100);
    unification.recordTickets(20);
    unification.recordSwitch({ topicRules: 2, conditions: 1, automationRules: 3 });
    unification.recordTickets(1);
    expect(unification.toSnapshot()).toMatchObject({ status: 'RUNNING', step: 'FINAL_PASS', rewritten: { tickets: 121, topicRules: 2, conditions: 1, automationRules: 3 } });
    expect(unification.peekEvents()).toEqual([]);
  });

  it('completes once after the final pass, recording every count; a second completion records nothing', () => {
    const unification = started();
    unification.recordTickets(120);
    unification.recordSwitch({ topicRules: 2, conditions: 1, automationRules: 0 });
    unification.pullEvents();
    clock.advance({ minutes: 3 });
    unification.complete(ctx());
    unification.complete(ctx());
    expect(unification.toSnapshot()).toMatchObject({ status: 'COMPLETED', step: 'DONE', completedAt: clock.now() });
    expect(unification.peekEvents().map((e) => [e.type, e.payload])).toEqual([
      [
        'products.organization-custom-field-unification-completed',
        { unificationId: unification.id, productId: PRODUCT, localFieldId: LOCAL, fieldId: ORG, key: 'Plan', tickets: 120, topicRules: 2, conditions: 1, automationRules: 0 },
      ],
    ]);
  });

  it('never completes before the switch, and a second switch keeps the first counts', () => {
    const unification = started();
    expect(() => unification.complete(ctx())).toThrow(/switch/);
    unification.recordSwitch({ topicRules: 2, conditions: 1, automationRules: 3 });
    unification.recordSwitch({ topicRules: 0, conditions: 0, automationRules: 0 });
    expect(unification.toSnapshot().rewritten).toMatchObject({ topicRules: 2, conditions: 1, automationRules: 3 });
  });

  it.each([[-1], [1.5], [Number.NaN]])('refuses a switch count of %s, like a count of tickets, recording nothing', (bad) => {
    const unification = started();
    expect(() => unification.recordTickets(bad)).toThrow(RangeError);
    for (const counts of [{ topicRules: bad, conditions: 0, automationRules: 0 }, { topicRules: 0, conditions: bad, automationRules: 0 }, { topicRules: 0, conditions: 0, automationRules: bad }]) {
      expect(() => unification.recordSwitch(counts)).toThrow(RangeError);
    }
    expect(unification.toSnapshot()).toMatchObject({ step: 'TICKETS', rewritten: { tickets: 0, topicRules: 0, conditions: 0, automationRules: 0 } });
  });

  it('fails with a bounded reason: it first undoes the tickets it rewrote (still running), then ends FAILED, recorded once with its reason and counts', () => {
    const unification = started();
    unification.recordTickets(40);
    unification.pullEvents();
    unification.fail('OPTIONS');
    expect(unification.toSnapshot()).toMatchObject({ status: 'RUNNING', step: 'REVERT', failureReason: 'OPTIONS', failedAt: null });
    expect(unification.running).toBe(true);
    unification.fail('TYPE'); // idempotent: the first reason stays
    clock.advance({ minutes: 1 });
    unification.finishFailure(ctx());
    unification.finishFailure(ctx());
    expect(unification.toSnapshot()).toMatchObject({ status: 'FAILED', step: 'DONE', failureReason: 'OPTIONS', failedAt: clock.now(), completedAt: null, rewritten: { tickets: 40 } });
    expect(unification.running).toBe(false);
    expect(unification.peekEvents().map((e) => [e.type, e.payload])).toEqual([
      [
        'products.organization-custom-field-unification-failed',
        { unificationId: unification.id, productId: PRODUCT, localFieldId: LOCAL, fieldId: ORG, key: 'Plan', reason: 'OPTIONS', tickets: 40, topicRules: 0, conditions: 0, automationRules: 0 },
      ],
    ]);
    expect(CustomFieldUnification.fromSnapshot(unification.toSnapshot()).toSnapshot()).toEqual(unification.toSnapshot());
  });

  it('never fails after the switch, and never finishes a failure that did not start', () => {
    const unification = started();
    expect(() => unification.finishFailure(ctx())).toThrow(/fail/);
    unification.recordSwitch({ topicRules: 0, conditions: 0, automationRules: 0 });
    expect(() => unification.fail('OPTIONS')).toThrow(/switch/);
  });

  it('round-trips through a snapshot and refuses one that breaks its invariants', () => {
    const unification = started();
    expect(CustomFieldUnification.fromSnapshot(unification.toSnapshot()).toSnapshot()).toEqual(unification.toSnapshot());
    expect(() => CustomFieldUnification.fromSnapshot({ ...unification.toSnapshot(), status: 'COMPLETED' })).toThrow(/invariants/);
    expect(() => CustomFieldUnification.fromSnapshot({ ...unification.toSnapshot(), status: 'FAILED', step: 'DONE', failedAt: clock.now() })).toThrow(/invariants/); // no reason
    expect(() => CustomFieldUnification.fromSnapshot({ ...unification.toSnapshot(), step: 'REVERT' })).toThrow(/invariants/); // reverting without a reason
    expect(() => CustomFieldUnification.fromSnapshot({ ...unification.toSnapshot(), rewritten: { tickets: -1, topicRules: 0, conditions: 0, automationRules: 0 } })).toThrow(/invariants/);
  });
});
