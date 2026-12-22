import { customFieldCatalogSchema, customFieldCreatedSchema, customFieldUnificationSchema, customFieldUnificationsSchema, ticketActivityPageSchema, ticketListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { expectOk } from './support/result.js';
import { admin, SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const OPTIONS = [
  { value: 'gold', label: 'Oro' },
  { value: 'free', label: 'Gratis' },
];

/**
 * ADR-0120 §5 «Unificar» through the real app: two products with their own `plan` field and tickets holding values; the tenant admin unifies both into the organization
 * field of that key; the background task rewrites the tickets, and afterwards the filter by the organization field finds both products' tickets, while the history
 * of a ticket still names the field through the merged entry.
 */
describe('organization custom field unification through the app: /v1/organization/custom-fields/{fieldId}/unifications', () => {
  const world = configurationWorld({ scheduler: { enabled: false } }); // the runner is driven by hand: its own loop, every 2 s, would run a task before a test reads it
  const { w } = world;
  const base = '/v1/organization/custom-fields';
  const productBase = (productId: string) => `/v1/products/${productId}/custom-fields`;
  const ownPlan = async (productId: string): Promise<string> =>
    customFieldCreatedSchema.parse((await w.as(w.http.post(productBase(productId)), await world.productAdminOf(productId)).send({ key: 'plan', label: 'Plan local', type: 'SELECT', options: OPTIONS }).expect(201)).body).id;
  /**
   * Runs the due tasks until the unifications are done. Two unifications of the same organization field may meet in one unit of work: the loser's run throws a
   * concurrency error and the runner retries it 30 s later (the handler's `RetryPolicy`), so each round moves the clock past that delay.
   */
  const runTasks = async (): Promise<void> => {
    const runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    for (let i = 0; i < 8; i += 1) {
      await runner.runDue();
      w.clock.advance({ seconds: 31 });
    }
  };

  it('unifies two products into the organization field, rewriting their tickets, so the filter by it spans both and the history still names the field', async () => {
    const org = customFieldCreatedSchema.parse((await w.as(w.http.post(base), world.owner).send({ key: 'Plan', label: 'Plan contratado', type: 'SELECT', options: [...OPTIONS, { value: 'pro', label: 'Pro' }] }).expect(201)).body).id;
    const localA = await ownPlan(w.productA);
    const localB = await ownPlan(w.productB);
    const ticketA = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { plan: 'free' } }).expect(201)).body.id as string;
    const ticketB = (await w.as(w.http.post('/v1/tickets'), await w.customer({}, w.productB, 'B')).send({ body: SECRET_BODY, customFields: { plan: 'gold' } }).expect(201)).body.id as string;
    await w.as(w.http.put(`/v1/tickets/${ticketA}/custom-fields`), w.agent(w.ada)).send({ values: { plan: 'gold' } }).expect(200);

    const offered = customFieldUnificationsSchema.parse((await w.as(w.http.get(`${base}/${org}/unifications`), world.owner).expect(200)).body);
    expect(offered.candidates.map((c) => [c.productId, c.localFieldId, c.tickets, c.eligible])).toEqual(
      expect.arrayContaining([
        [w.productA, localA, 1, true],
        [w.productB, localB, 1, true],
      ]),
    );
    expect(JSON.stringify(offered)).not.toContain(ticketA);
    await w.as(w.http.get(`${base}/${org}/unifications`), await world.productAdminOf(w.productA)).expect(403);

    const started = customFieldUnificationSchema.parse((await w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productA, localFieldId: localA }).expect(201)).body);
    expect(started).toMatchObject({ productId: w.productA, localFieldId: localA, status: 'RUNNING', ticketsAtStart: 1 });
    await w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productB, localFieldId: localB }).expect(201);
    // read only while it runs: the product's field and the organization field
    const adminA = await world.productAdminOf(w.productA);
    expect((customFieldCatalogSchema.parse((await w.as(w.http.get(productBase(w.productA)), adminA).expect(200)).body).fields.find((f) => f.id === localA))?.unifyingInto).toBe(org);
    expect(w.problem(await w.as(w.http.put(`${productBase(w.productA)}/${localA}`), adminA).send({ label: 'Otro', help: null, options: OPTIONS, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null }).expect(409))).toMatchObject({ code: 'CUSTOM_FIELD_UNIFYING' });
    expect(w.problem(await w.as(w.http.post(`${base}/${org}/archive`), world.owner).expect(409))).toMatchObject({ code: 'CUSTOM_FIELD_UNIFYING' });

    await runTasks();
    const done = customFieldUnificationSchema.parse((await w.as(w.http.get(`${base}/${org}/unifications/${started.id}`), world.owner).expect(200)).body);
    expect(done).toMatchObject({ status: 'COMPLETED', rewritten: { tickets: 1 } });

    const both = await world.agentWith(w.productA, 'SUPERVISOR', 'Supervisor of A and B');
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: both.id, productId: w.productB, role: 'SUPERVISOR' }));
    const ids = async (who: Headers, query: string) => ticketListSchema.parse((await w.as(w.http.get(`/v1/tickets?${query}`), who).expect(200)).body).items.map((item) => item.id);
    expect(new Set(await ids(both.headers, `customField=${org}:is:gold`))).toEqual(new Set([ticketA, ticketB]));

    const catalogA = customFieldCatalogSchema.parse((await w.as(w.http.get(productBase(w.productA)), adminA).expect(200)).body);
    expect(catalogA.fields.find((f) => f.id === org)).toMatchObject({ scope: 'ORGANIZATION', label: 'Plan contratado', archived: false });
    expect(catalogA.fields.find((f) => f.id === localA)).toMatchObject({ archived: true, mergedInto: org, label: 'Plan contratado' });

    await w.dispatcher.drain();
    const history = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketA}/activity`), w.agent(w.ada)).expect(200)).body);
    const change = history.items.find((item) => item.type === 'CUSTOM_FIELDS_CHANGED') as { changes: { fieldId: string }[] } | undefined;
    expect(change?.changes[0]?.fieldId).toBe(localA); // the history keeps the old id; the catalog names it through mergedInto

    const audit = await w.connection.collection<{ eventType: string; facts: Record<string, unknown> }>('audit_entries').find({ eventType: { $regex: 'unification' } }).toArray();
    expect(audit.map((e) => e.eventType).sort()).toEqual([
      'products.organization-custom-field-unification-completed',
      'products.organization-custom-field-unification-completed',
      'products.organization-custom-field-unification-started',
      'products.organization-custom-field-unification-started',
    ]);
    expect(audit.find((e) => e.eventType.endsWith('completed') && e.facts['localFieldId'] === localA)?.facts).toMatchObject({ fieldId: org, key: 'Plan', tickets: 1 });
    expect(JSON.stringify(audit)).not.toMatch(/Oro|Gratis|Plan local/);
  });

  it('answers repeated and concurrent requests while it runs with the same unification and one task, and keeps the organization field read only', async () => {
    const org = customFieldCreatedSchema.parse((await w.as(w.http.post(base), world.owner).send({ key: 'plan', label: 'Plan', type: 'SELECT', options: OPTIONS }).expect(201)).body).id;
    const localA = await ownPlan(w.productA);
    await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { plan: 'free' } }).expect(201);
    const ask = () => w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productA, localFieldId: localA });
    const concurrent = await Promise.all([ask(), ask()]);
    const repeated = await ask();
    const answers = [...concurrent, repeated].map((r) => customFieldUnificationSchema.parse(r.body));
    expect([...concurrent, repeated].map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(answers.map((a) => a.id)).size).toBe(1);
    expect(answers.map((a) => a.status)).toEqual(['RUNNING', 'RUNNING', 'RUNNING']);
    const id = answers[0]?.id as string;
    expect(await w.connection.collection('custom_field_unifications').countDocuments({ status: 'RUNNING' })).toBe(1);
    expect(await w.connection.collection('scheduled_tasks').countDocuments({ type: 'products.unify-custom-field', dedupeKey: `unify-custom-field:${id}` })).toBe(1);
    const listed = customFieldUnificationsSchema.parse((await w.as(w.http.get(`${base}/${org}/unifications`), world.owner).expect(200)).body);
    expect(listed.unifications.map((u) => u.id)).toEqual([id]);
    expect(w.problem(await w.as(w.http.put(`${base}/${org}`), world.owner).send({ label: 'Otro', help: null, options: OPTIONS }).expect(409))).toMatchObject({ code: 'CUSTOM_FIELD_UNIFYING' });
  });

  it('shows FAILED with its reason when the pair no longer holds at the switch, merging nothing, and releases both fields so it can be tried again', async () => {
    const org = customFieldCreatedSchema.parse((await w.as(w.http.post(base), world.owner).send({ key: 'plan', label: 'Plan', type: 'SELECT', options: OPTIONS }).expect(201)).body).id;
    const localA = await ownPlan(w.productA);
    const ticket = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { plan: 'free' } }).expect(201)).body.id as string;
    const started = customFieldUnificationSchema.parse((await w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productA, localFieldId: localA }).expect(201)).body);
    // A change that raced the request and the read-only guard: the organization field lost the option `gold` the product's field has.
    await w.connection.collection('organization_custom_field_catalogs').updateOne({}, { $pull: { 'fields.$[].options': { value: 'gold' } } } as never);
    await runTasks();
    const failed = customFieldUnificationSchema.parse((await w.as(w.http.get(`${base}/${org}/unifications/${started.id}`), world.owner).expect(200)).body);
    expect(failed).toMatchObject({ status: 'FAILED', failureReason: 'OPTIONS', completedAt: null });
    expect(failed.failedAt).not.toBeNull();
    expect(JSON.stringify(failed)).not.toMatch(/gold|free|Oro|Gratis/);
    await w.dispatcher.drain();
    const audited = await w.connection.collection<{ eventType: string; facts: Record<string, unknown> }>('audit_entries').find({ eventType: 'products.organization-custom-field-unification-failed' }).toArray();
    expect(audited.map((e) => e.facts)).toEqual([{ unificationId: started.id, productId: w.productA, localFieldId: localA, fieldId: org, key: 'plan', reason: 'OPTIONS', tickets: 1, topicRules: 0, conditions: 0, automationRules: 0 }]);
    expect(JSON.stringify(audited)).not.toMatch(/gold|free|Oro|Gratis|Plan local/);

    const adminA = await world.productAdminOf(w.productA);
    const field = customFieldCatalogSchema.parse((await w.as(w.http.get(productBase(w.productA)), adminA).expect(200)).body).fields.find((f) => f.id === localA);
    expect(field).toMatchObject({ archived: false, key: 'plan' });
    expect(field?.unifyingInto).toBeUndefined();
    expect(field?.mergedInto).toBeUndefined();
    const values = (await w.connection.collection('tickets').findOne({ _id: toBinary(ticket) } as never))?.['customFields'] as { fieldId: unknown; key: string }[];
    expect(values.map((v) => [String(v.fieldId), v.key])).toEqual([[String(toBinary(localA)), 'plan']]);
    // both fields are editable again
    await w.as(w.http.put(`${productBase(w.productA)}/${localA}`), adminA).send({ label: 'Plan propio', help: null, options: OPTIONS, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null }).expect(204);
    await w.as(w.http.put(`${base}/${org}`), world.owner).send({ label: 'Plan', help: null, options: OPTIONS }).expect(204);
    // and it can be tried again: offered as a candidate, and a new request starts a new unification
    const offered = customFieldUnificationsSchema.parse((await w.as(w.http.get(`${base}/${org}/unifications`), world.owner).expect(200)).body);
    expect(offered.candidates.map((c) => [c.localFieldId, c.eligible])).toEqual([[localA, true]]);
    const again = customFieldUnificationSchema.parse((await w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productA, localFieldId: localA }).expect(201)).body);
    expect(again.id).not.toBe(started.id);
    await runTasks();
    expect(customFieldUnificationSchema.parse((await w.as(w.http.get(`${base}/${org}/unifications/${again.id}`), world.owner).expect(200)).body)).toMatchObject({ status: 'COMPLETED', failureReason: null });
  });

  it('reads a unification only under the field it goes into, and answers 404 for an id that is not one', async () => {
    const org = customFieldCreatedSchema.parse((await w.as(w.http.post(base), world.owner).send({ key: 'plan', label: 'Plan', type: 'SELECT', options: OPTIONS }).expect(201)).body).id;
    const another = customFieldCreatedSchema.parse((await w.as(w.http.post(base), world.owner).send({ key: 'seats', label: 'Puestos', type: 'NUMBER' }).expect(201)).body).id;
    const localA = await ownPlan(w.productA);
    const started = customFieldUnificationSchema.parse((await w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productA, localFieldId: localA }).expect(201)).body);
    expect(customFieldUnificationSchema.parse((await w.as(w.http.get(`${base}/${org}/unifications/${started.id.toUpperCase()}`), world.owner).expect(200)).body).id).toBe(started.id);
    for (const path of [`${base}/${another}/unifications/${started.id}`, `${base}/${org}/unifications/not-an-id`, `${base}/${org}/unifications/${started.id.slice(0, -1)}`]) {
      const problem = w.problem(await w.as(w.http.get(path), world.owner).expect(404));
      expect(problem).toMatchObject({ code: 'CUSTOM_FIELD_UNIFICATION_NOT_FOUND' });
      expect(problem.detail).not.toContain('not-an-id'); // the id is never repeated in the answer's text (the instance is the request's path)
    }
  });

  it('refuses a pair that does not meet the requirements, naming why, and a product field that is not of the product', async () => {
    const org = customFieldCreatedSchema.parse((await w.as(w.http.post(base), world.owner).send({ key: 'plan', label: 'Plan', type: 'TEXT' }).expect(201)).body).id;
    const localA = await ownPlan(w.productA);
    expect(w.problem(await w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productA, localFieldId: localA }).expect(409))).toMatchObject({ code: 'CUSTOM_FIELD_UNIFICATION_INELIGIBLE', reason: 'TYPE' });
    expect(w.problem(await w.as(w.http.post(`${base}/${org}/unifications`), world.owner).send({ productId: w.productB, localFieldId: localA }).expect(404))).toMatchObject({ code: 'CUSTOM_FIELD_NOT_FOUND' });
    expect(w.problem(await w.as(w.http.post(`${base}/${org}/unifications`), await world.productAdminOf(w.productA)).send({ productId: w.productA, localFieldId: localA }).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
  });
});
