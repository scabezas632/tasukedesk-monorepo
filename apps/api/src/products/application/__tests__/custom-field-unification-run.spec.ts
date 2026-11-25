import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryCustomFieldUnificationAutomations, InMemoryCustomFieldUnificationTickets } from '../../../../test/in-memory/in-memory-custom-field-unification-stores.js';
import { InMemoryCustomFieldUnificationRepository } from '../../../../test/in-memory/in-memory-custom-field-unification.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { CustomFieldUnification } from '../../domain/custom-field-unification.js';
import { OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { RunCustomFieldUnification } from '../custom-field-unification-run.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const CANARY = 'canary-value-never-logged';

describe('RunCustomFieldUnification (ADR-0120 §5 «Unificar», §9)', () => {
  let unifications: InMemoryCustomFieldUnificationRepository;
  let catalogs: InMemoryCustomFieldCatalogRepository;
  let organizations: InMemoryOrganizationCustomFieldCatalogRepository;
  let trees: InMemoryTopicTreeRepository;
  let tickets: InMemoryCustomFieldUnificationTickets;
  let automations: InMemoryCustomFieldUnificationAutomations;
  let logger: FakeAppLogger;
  let ids: { orgPlan: string; local: string; detail: string; topic: string; unification: string };
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-24T10:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const run = (batchSize = 2, batchesPerRun = 50) =>
    new RunCustomFieldUnification({ unifications, catalogs, organizations, trees, tickets, automations, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, batchSize, batchesPerRun });
  const execute = (runner = run()) => runner.execute({ tenantId: TEST_TENANT_ID, unificationId: ids.unification });
  const unification = async () => (await unifications.findById(ids.unification)).unwrap().toSnapshot();

  beforeEach(async () => {
    unifications = new InMemoryCustomFieldUnificationRepository();
    catalogs = new InMemoryCustomFieldCatalogRepository();
    organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    trees = new InMemoryTopicTreeRepository();
    tickets = new InMemoryCustomFieldUnificationTickets();
    automations = new InMemoryCustomFieldUnificationAutomations();
    logger = new FakeAppLogger();
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const orgPlan = expectOk(organization.addField({ key: 'Plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'pro', label: 'Pro' }] }, ctx()));
    expectOk(await organizations.save(organization));
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    const local = expectOk(catalog.addField({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }] }, ctx()));
    const detail = expectOk(catalog.addField({ key: 'detail', label: 'Detalle', type: 'TEXT', condition: { fieldId: local, values: ['pro'], raiseTo: 'REQUIRED' } }, ctx()));
    expectOk(catalog.startUnification(local, organization.field(orgPlan) as never, ctx()));
    expectOk(await catalogs.save(catalog));
    const tree = expectOk(TopicTree.plant(PRODUCT));
    const topic = expectOk(tree.addTopic({ name: 'Facturación', parentTopicId: null }, ctx()));
    expectOk(tree.setFieldRule(topic, local, 'REQUIRED', ctx()));
    expectOk(await trees.save(tree));
    for (let i = 1; i <= 5; i += 1) tickets.hold(`t-${i}`, [{ fieldId: local, key: 'plan', value: CANARY }]);
    automations.rules.set(PRODUCT, [[local], ['other']]);
    const started = CustomFieldUnification.start({ productId: PRODUCT, localFieldId: local, organizationFieldId: orgPlan, key: 'Plan', tickets: 5 }, ctx());
    expectOk(await unifications.save(started));
    catalogs.outbox.length = 0;
    unifications.outbox.length = 0;
    ids = { orgPlan, local, detail, topic, unification: started.id };
  });

  it('rewrites the tickets in batches, switches the catalog, topic rules and automations, takes a last pass and completes with every count', async () => {
    expect(await execute()).toBe('DONE');
    expect(tickets.batches).toEqual([2, 2, 1, 0, 0]);
    expect([...tickets.tickets.values()].flat().every((v) => v.fieldId === ids.orgPlan && v.key === 'Plan')).toBe(true);
    const catalog = (await catalogs.findByProduct(PRODUCT)).unwrap();
    expect(catalog.field(ids.local)).toMatchObject({ archived: true, mergedInto: ids.orgPlan });
    expect(catalog.field(ids.detail)?.condition?.fieldId).toBe(ids.orgPlan);
    expect((await trees.findByProduct(PRODUCT)).unwrap().topic(ids.topic)?.fieldRules).toEqual([{ fieldId: ids.orgPlan, rule: 'REQUIRED' }]);
    expect(automations.rules.get(PRODUCT)).toEqual([[ids.orgPlan], ['other']]);
    expect([...tickets.merges.values()]).toEqual([{ from: ids.local, to: ids.orgPlan, key: 'Plan' }]); // a stale save stores the organization field's id from the switch on
    expect(await unification()).toMatchObject({ status: 'COMPLETED', rewritten: { tickets: 5, topicRules: 1, conditions: 1, automationRules: 1 } });
    expect(unifications.outbox.map((e) => [e.type, e.payload])).toEqual([
      [
        'products.organization-custom-field-unification-completed',
        { unificationId: ids.unification, productId: PRODUCT, localFieldId: ids.local, fieldId: ids.orgPlan, key: 'Plan', tickets: 5, topicRules: 1, conditions: 1, automationRules: 1 },
      ],
    ]);
    expect(catalogs.outbox.map((e) => e.type)).toEqual(['products.custom-field-archived', 'products.custom-field-adopted']);
  });

  it('stops after its share of batches and resumes where it left off on the next run', async () => {
    const runner = run(2, 2);
    expect(await execute(runner)).toBe('MORE');
    expect(await unification()).toMatchObject({ status: 'RUNNING', step: 'TICKETS', rewritten: { tickets: 4 } });
    expect(await execute(runner)).toBe('MORE');
    expect(await unification()).toMatchObject({ step: 'FINAL_PASS', rewritten: { tickets: 5 } });
    expect(await execute(runner)).toBe('DONE');
    expect(await unification()).toMatchObject({ status: 'COMPLETED', rewritten: { tickets: 5 } });
  });

  it('takes in the last pass a ticket written with the old id after the switch, and passes again until none holds it', async () => {
    let written = 0;
    tickets.beforeBatch = () => {
      const switched = [...tickets.tickets.values()].flat().every((v) => v.fieldId !== ids.local);
      if (switched && written < 2) {
        written += 1;
        tickets.hold(`late-${written}`, [{ fieldId: ids.local, key: 'plan', value: 'pro' }]);
      }
    };
    expect(await execute()).toBe('DONE');
    expect(await tickets.countHolding(ids.local)).toBe(0);
    expect(await unification()).toMatchObject({ status: 'COMPLETED', rewritten: { tickets: 7 } });
  });

  it('does nothing for a unification that is completed, and nothing for one that does not exist', async () => {
    expect(await execute()).toBe('DONE');
    tickets.batches.length = 0;
    expect(await execute()).toBe('DONE');
    expect(tickets.batches).toEqual([]);
    expect(await run().execute({ tenantId: TEST_TENANT_ID, unificationId: '00000000-0000-7000-8000-00000000ffff' })).toBe('GONE');
  });

  const released = async () => {
    const catalog = (await catalogs.findByProduct(PRODUCT)).unwrap();
    expect(catalog.field(ids.local)).toMatchObject({ archived: false, key: 'plan' });
    expect(catalog.field(ids.local)?.unifyingInto).toBeUndefined();
    expect(catalog.field(ids.local)?.mergedInto).toBeUndefined();
    expect(catalog.field(ids.detail)?.condition?.fieldId).toBe(ids.local);
    expect((await trees.findByProduct(PRODUCT)).unwrap().topic(ids.topic)?.fieldRules).toEqual([{ fieldId: ids.local, rule: 'REQUIRED' }]);
    expect(automations.rules.get(PRODUCT)).toEqual([[ids.local], ['other']]);
    expect(tickets.merges.size).toBe(0);
    // every ticket the batches had rewritten holds the product's field again, with its own key
    expect([...tickets.tickets.values()].flat().every((v) => v.fieldId === ids.local && v.key === 'plan')).toBe(true);
  };

  it('ends FAILED when the organization field is gone at the switch: nothing merged, the tickets back on the product field, both fields released', async () => {
    organizations.clear();
    expect(await execute()).toBe('DONE');
    await released();
    expect(await unification()).toMatchObject({ status: 'FAILED', step: 'DONE', failureReason: 'ORGANIZATION_FIELD_UNAVAILABLE', completedAt: null, rewritten: { tickets: 5 } });
    expect(unifications.outbox.map((e) => [e.type, e.payload])).toEqual([
      [
        'products.organization-custom-field-unification-failed',
        { unificationId: ids.unification, productId: PRODUCT, localFieldId: ids.local, fieldId: ids.orgPlan, key: 'Plan', reason: 'ORGANIZATION_FIELD_UNAVAILABLE', tickets: 5, topicRules: 0, conditions: 0, automationRules: 0 },
      ],
    ]);
  });

  it('ends FAILED with the requirement that no longer holds at the switch, logging why, and the field can be unified again', async () => {
    const organization = (await organizations.findByTenant(TEST_TENANT_ID)).unwrap();
    expectOk(organization.changeField(ids.orgPlan, { label: 'Plan', options: [{ value: 'basic', label: 'Básico' }] }, ctx())); // a change that raced the request
    expectOk(await organizations.save(organization));
    expect(await execute()).toBe('DONE');
    await released();
    expect(await unification()).toMatchObject({ status: 'FAILED', failureReason: 'OPTIONS' });
    expect((await unifications.findRunningOf(ids.local)).isNone()).toBe(true);
    expect(logger.errors.map((l) => [l.event, l.fields])).toEqual([['custom_field_unification_ineligible', { tenantId: TEST_TENANT_ID, unificationId: ids.unification, productId: PRODUCT, fieldId: ids.orgPlan, localFieldId: ids.local, key: 'Plan', reason: 'OPTIONS' }]]);
    expect(logger.lines().map((l) => l.event)).toContain('custom_field_unification_failed');
    expect(JSON.stringify([...logger.lines(), ...logger.errors])).not.toContain(CANARY);
  });

  it('undoes in batches, resumable, and checks again inside the unit of work that ends it that no ticket of the product holds the organization field', async () => {
    organizations.clear();
    const countHoldingIn = tickets.countHoldingIn.bind(tickets);
    let late = false;
    tickets.countHoldingIn = async (productId, fieldId) => {
      if (!late && (await unification()).step === 'REVERT' && (await countHoldingIn(productId, fieldId)) === 0) {
        late = true; // a stale save wrote the organization field's id after the last undo batch
        tickets.hold('late', [{ fieldId: ids.orgPlan, key: 'Plan', value: 'pro' }]);
      }
      return countHoldingIn(productId, fieldId);
    };
    const runner = run(2, 3);
    expect(await execute(runner)).toBe('MORE');
    for (let i = 0; i < 10 && (await unification()).status === 'RUNNING'; i += 1) await execute(runner);
    expect(late).toBe(true);
    await released();
    expect(await unification()).toMatchObject({ status: 'FAILED' });
  });

  it('checks again, inside the unit of work that completes, that no ticket holds the old id, and passes again when one does', async () => {
    const countHolding = tickets.countHolding.bind(tickets);
    let late = false;
    tickets.countHolding = async (fieldId) => {
      // A ticket written with the old id after the last empty batch, before the completion commits.
      if (!late && (await unification()).step === 'FINAL_PASS' && (await countHolding(fieldId)) === 0) {
        late = true;
        tickets.hold('late', [{ fieldId: ids.local, key: 'plan', value: 'pro' }]);
      }
      return countHolding(fieldId);
    };
    expect(await execute()).toBe('DONE');
    expect(late).toBe(true);
    expect(await countHolding(ids.local)).toBe(0);
    expect(await unification()).toMatchObject({ status: 'COMPLETED', rewritten: { tickets: 6 } });
  });

  it('logs ids, the key, counts and the tenant only, never a value (golden rule 7)', async () => {
    await execute();
    const lines = [...logger.lines(), ...logger.errors];
    expect(lines.map((l) => l.event)).toEqual(['custom_field_unification_switched', 'custom_field_unification_completed']);
    expect(JSON.stringify(lines)).not.toContain(CANARY);
    for (const line of lines) expect(Object.keys(line.fields).every((k) => ['tenantId', 'unificationId', 'productId', 'fieldId', 'localFieldId', 'key', 'tickets', 'topicRules', 'conditions', 'automationRules'].includes(k))).toBe(true);
  });
});
