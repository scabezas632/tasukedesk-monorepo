import { bulkAdoptionResultSchema, customerFormSchema, customFieldCatalogSchema, customFieldCreatedSchema, organizationCustomFieldCatalogSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_LABEL = 'Secret organization label';
const PLAN = { key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] };

/**
 * The organization's custom field catalog through the real app (ADR-0120 §1-§3, §6, §7, §11): the tenant admin keeps it, a PRODUCT_ADMIN adopts its fields, the customer
 * form shows the organization's label, and an archive in the organization reaches every product. The guard only authenticates; the use cases authorize (golden rule 9).
 */
describe('organization custom fields through the app: /v1/organization/custom-fields', () => {
  const world = configurationWorld();
  const { w } = world;
  const base = '/v1/organization/custom-fields';
  const productBase = (productId: string) => `/v1/products/${productId}/custom-fields`;
  const addPlan = async (body: object = PLAN): Promise<string> => customFieldCreatedSchema.parse((await w.as(w.http.post(base), world.owner).send(body).expect(201)).body).id;
  const adopt = (who: Headers, productId: string, fieldId: string, body: object = {}) => w.as(w.http.post(`${productBase(productId)}/${fieldId}/adopt`), who).send(body);
  const catalogOf = async (who: Headers, productId: string) => customFieldCatalogSchema.parse((await w.as(w.http.get(productBase(productId)), who).expect(200)).body);

  it('lets the tenant admin keep the catalog: add, change, archive and restore; the events carry the id and key only', async () => {
    const fieldId = await addPlan({ ...PLAN, label: SECRET_LABEL });
    await w.as(w.http.put(`${base}/${fieldId}`), world.owner).send({ label: 'Plan contratado', help: 'Lo contratado', options: PLAN.options }).expect(204);
    await w.as(w.http.post(`${base}/${fieldId}/archive`), world.owner).expect(204);
    await w.as(w.http.post(`${base}/${fieldId}/restore`), world.owner).expect(204);
    const res = await w.as(w.http.get(base), world.owner).expect(200);
    expect(organizationCustomFieldCatalogSchema.parse(res.body)).toEqual(res.body);
    expect(organizationCustomFieldCatalogSchema.parse(res.body)).toEqual({
      maxActiveFields: 30,
      fields: [{ id: fieldId, key: 'plan', label: 'Plan contratado', help: 'Lo contratado', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: PLAN.options, archived: false, adoptedBy: [] }],
    });
    expect(w.problem(await w.as(w.http.post(base), world.owner).send({ ...PLAN, key: 'PLAN' }).expect(422))).toMatchObject({ code: 'ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN', field: 'key' });
    expect(w.problem(await w.as(w.http.put(`${base}/not-an-id`), world.owner).send({ label: 'X', help: null, options: [] }).expect(404))).toMatchObject({ code: 'ORGANIZATION_CUSTOM_FIELD_NOT_FOUND' });

    await w.dispatcher.drain();
    const outbox = await w.connection.collection<{ type: string; payload: unknown }>('outbox').find({ type: { $regex: '^products\\.organization-custom-field' } }).toArray();
    expect(outbox.map((e) => e.type)).toEqual(['added', 'changed', 'archived', 'restored'].map((what) => `products.organization-custom-field-${what}`));
    expect(outbox.map((e) => e.payload)).toEqual(outbox.map(() => ({ fieldId, key: 'plan' })));
    expect(JSON.stringify(outbox)).not.toContain(SECRET_LABEL);
    const audit = await w.connection.collection<{ eventType: string; facts: unknown }>('audit_entries').find({ eventType: { $regex: '^products\\.organization-custom-field' } }).toArray();
    expect(audit.map((e) => e.facts)).toEqual(outbox.map(() => ({ fieldId, key: 'plan' })));
  });

  it('refuses every write to anybody but the tenant admin, and lets a PRODUCT_ADMIN read it to adopt', async () => {
    const fieldId = await addPlan();
    const productAdmin = await world.productAdminOf(w.productA);
    for (const who of [productAdmin, w.agent(w.ada), await world.agentWithoutRole()]) {
      expect(w.problem(await w.as(w.http.post(base), who).send({ ...PLAN, key: 'other' }).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
      await w.as(w.http.post(`${base}/${fieldId}/archive`), who).expect(403);
      await w.as(w.http.post(`${base}/${fieldId}/adoptions`), who).send({ productIds: [w.productA] }).expect(403);
    }
    await w.as(w.http.get(base), productAdmin).expect(200);
    await w.as(w.http.get(base), w.agent(w.ada)).expect(403);
    await w.as(w.http.get(base), await w.customer()).expect(401);
  });

  it('names, to the tenant admin only, the products where each field is adopted and active (§12)', async () => {
    const fieldId = await addPlan();
    const vip = await addPlan({ key: 'vip', label: 'VIP', type: 'CHECKBOX' });
    const adminA = await world.productAdminOf(w.productA);
    await adopt(adminA, w.productA, fieldId).expect(204);
    const nameA = ((await w.as(w.http.get(`/v1/products/${w.productA}`), world.owner).expect(200)).body as { name: string }).name;
    const read = async (who: Headers) => organizationCustomFieldCatalogSchema.parse((await w.as(w.http.get(base), who).expect(200)).body);
    expect((await read(world.owner)).fields.map((f) => [f.id, f.adoptedBy])).toEqual([
      [fieldId, [{ productId: w.productA, name: nameA }]],
      [vip, []],
    ]);
    const raw = (await w.as(w.http.get(base), adminA).expect(200)).body as { fields: object[] };
    expect(raw.fields.every((f) => !('adoptedBy' in f))).toBe(true);
    await w.as(w.http.post(`${productBase(w.productA)}/${fieldId}/stop-using`), adminA).expect(204);
    expect((await read(world.owner)).fields[0]?.adoptedBy).toEqual([]);
  });

  it('adopts in a product, shows the organization label in GET /v1/me/form and a rename at once, and refuses editing the shared part in the product', async () => {
    const fieldId = await addPlan();
    const admin = await world.productAdminOf(w.productA);
    await adopt(admin, w.productA, fieldId, { defaultRule: 'REQUIRED' }).expect(204);
    expect((await catalogOf(admin, w.productA)).fields).toEqual([expect.objectContaining({ id: fieldId, scope: 'ORGANIZATION', key: 'plan', label: 'Plan', defaultRule: 'REQUIRED' })]);
    const form = async () => customerFormSchema.parse((await w.as(w.http.get('/v1/me/form'), await w.customer()).expect(200)).body);
    expect((await form()).fields).toEqual([expect.objectContaining({ id: fieldId, key: 'plan', label: 'Plan', options: PLAN.options, defaultRule: 'REQUIRED' })]);

    await w.as(w.http.put(`${base}/${fieldId}`), world.owner).send({ label: 'Plan contratado', help: null, options: PLAN.options }).expect(204);
    expect((await form()).fields[0]?.label).toBe('Plan contratado');

    const put = (label: string) =>
      w.as(w.http.put(`${productBase(w.productA)}/${fieldId}`), admin).send({ label, help: null, options: PLAN.options, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: true, condition: null });
    expect(w.problem(await put('Otro nombre').expect(409))).toMatchObject({ code: 'CUSTOM_FIELD_SHARED_WITH_ORGANIZATION' });
    await put('Plan contratado').expect(204);
    expect((await catalogOf(admin, w.productA)).fields[0]).toMatchObject({ defaultRule: 'OPTIONAL', sharedWithIntegrations: true });

    await w.as(w.http.post(`${productBase(w.productA)}/${fieldId}/stop-using`), admin).expect(204);
    expect((await form()).fields).toEqual([]);
    expect(w.problem(await adopt(admin, w.productA, '00000000-0000-7000-8000-0000000000ee').expect(404))).toMatchObject({ code: 'ORGANIZATION_CUSTOM_FIELD_NOT_FOUND' });
  });

  it('emits the scope of every field in the product catalog view, as the wire carries it', async () => {
    const fieldId = await addPlan();
    const admin = await world.productAdminOf(w.productA);
    const own = customFieldCreatedSchema.parse((await w.as(w.http.post(productBase(w.productA)), admin).send({ key: 'own', label: 'Propio', type: 'TEXT' }).expect(201)).body).id;
    await adopt(admin, w.productA, fieldId).expect(204);
    const raw = (await w.as(w.http.get(productBase(w.productA)), admin).expect(200)).body as { fields: { id: string; scope?: unknown }[] };
    expect(raw.fields.map((f) => [f.id, f.scope])).toEqual([
      [own, 'PRODUCT'],
      [fieldId, 'ORGANIZATION'],
    ]);
  });

  it('answers adopt and stop using with 204, idempotent, refusing an unknown body member, a rule outside the set and stopping a controller', async () => {
    const fieldId = await addPlan();
    const admin = await world.productAdminOf(w.productA);
    for (const body of [{ defaultRule: 'REQUIRED', label: 'Otro' }, { defaultRule: 'MANDATORY' }]) {
      expect(w.problem(await adopt(admin, w.productA, fieldId, body).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect((await catalogOf(admin, w.productA)).fields).toEqual([]);
    await adopt(admin, w.productA, fieldId).expect(204);
    await adopt(admin, w.productA, fieldId).expect(204);
    const contract = customFieldCreatedSchema.parse(
      (await w.as(w.http.post(productBase(w.productA)), admin).send({ key: 'contract', label: 'Contrato', type: 'TEXT', condition: { fieldId, values: ['enterprise'], raiseTo: 'REQUIRED' } }).expect(201)).body,
    ).id;
    const stopUsing = () => w.as(w.http.post(`${productBase(w.productA)}/${fieldId}/stop-using`), admin);
    const refused = await stopUsing().expect(409);
    expect(w.problem(refused)).toMatchObject({ code: 'CUSTOM_FIELD_CONTROLS_OTHERS' });
    expect((refused.body as { dependentFieldId: string }).dependentFieldId).toBe(contract);
    await w.as(w.http.post(`${productBase(w.productA)}/${contract}/archive`), admin).expect(204);
    await stopUsing().expect(204);
    await stopUsing().expect(204);
    expect((await catalogOf(admin, w.productA)).fields.find((f) => f.id === fieldId)?.archived).toBe(true);
  });

  it('refuses archiving a field that controls an active field in a product, naming it, and otherwise archives it in every product that adopted it', async () => {
    const fieldId = await addPlan();
    const adminA = await world.productAdminOf(w.productA);
    const adminB = await world.productAdminOf(w.productB);
    const bulk = await w.as(w.http.post(`${base}/${fieldId}/adoptions`), world.owner).send({ productIds: [w.productA, w.productB] }).expect(200);
    expect(bulkAdoptionResultSchema.parse(bulk.body).products).toEqual([
      { productId: w.productA, outcome: 'ADOPTED' },
      { productId: w.productB, outcome: 'ADOPTED' },
    ]);
    expect((await catalogOf(adminB, w.productB)).fields[0]).toMatchObject({ id: fieldId, defaultRule: 'HIDDEN' });
    const contract = customFieldCreatedSchema.parse(
      (await w.as(w.http.post(productBase(w.productA)), adminA).send({ key: 'contract', label: 'Contrato', type: 'TEXT', condition: { fieldId, values: ['enterprise'], raiseTo: 'REQUIRED' } }).expect(201)).body,
    ).id;

    const refused = await w.as(w.http.post(`${base}/${fieldId}/archive`), world.owner).expect(409);
    expect(w.problem(refused)).toMatchObject({ code: 'ORGANIZATION_CUSTOM_FIELD_IN_USE' });
    expect((refused.body as { productIds: string[] }).productIds).toEqual([w.productA]);

    await w.as(w.http.post(`${productBase(w.productA)}/${contract}/archive`), adminA).expect(204);
    await w.as(w.http.post(`${base}/${fieldId}/archive`), world.owner).expect(204);
    for (const [who, productId] of [[adminA, w.productA], [adminB, w.productB]] as const) {
      expect((await catalogOf(who, productId)).fields.find((f) => f.id === fieldId)?.archived).toBe(true);
    }
    await w.as(w.http.post(`${base}/${fieldId}/restore`), world.owner).expect(204);
    expect((await catalogOf(adminB, w.productB)).fields.find((f) => f.id === fieldId)?.archived).toBe(true);
  });

  it('promotes a product field to the organization with the same id (§5): the product keeps its part, another product can adopt it, and refusals change nothing', async () => {
    const adminA = await world.productAdminOf(w.productA);
    const adminB = await world.productAdminOf(w.productB);
    const own = customFieldCreatedSchema.parse((await w.as(w.http.post(productBase(w.productA)), adminA).send({ ...PLAN, label: SECRET_LABEL, defaultRule: 'REQUIRED' }).expect(201)).body).id;
    const promote = (who: Headers, body: object) => w.as(w.http.post(`${base}/promotions`), who).send(body);

    expect(w.problem(await promote(adminA, { productId: w.productA, fieldId: own }).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(w.problem(await promote(world.owner, { productId: w.productA, fieldId: own, label: 'Otro' }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(w.problem(await promote(world.owner, { productId: '00000000-0000-7000-8000-0000000000ee', fieldId: own }).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
    expect(w.problem(await promote(world.owner, { productId: w.productB, fieldId: own }).expect(404))).toMatchObject({ code: 'CUSTOM_FIELD_NOT_FOUND' });

    expect(customFieldCreatedSchema.parse((await promote(world.owner, { productId: w.productA, fieldId: own }).expect(201)).body)).toEqual({ id: own });
    expect((await catalogOf(adminA, w.productA)).fields).toEqual([expect.objectContaining({ id: own, scope: 'ORGANIZATION', key: 'plan', label: SECRET_LABEL, options: PLAN.options, defaultRule: 'REQUIRED', archived: false })]);
    const organization = organizationCustomFieldCatalogSchema.parse((await w.as(w.http.get(base), world.owner).expect(200)).body);
    expect(organization.fields.map((f) => [f.id, f.key, f.label, f.adoptedBy?.map((a) => a.productId)])).toEqual([[own, 'plan', SECRET_LABEL, [w.productA]]]);
    expect(w.problem(await promote(world.owner, { productId: w.productA, fieldId: own }).expect(409))).toMatchObject({ code: 'CUSTOM_FIELD_SHARED_WITH_ORGANIZATION' });

    const sameKey = customFieldCreatedSchema.parse((await w.as(w.http.post(productBase(w.productB)), adminB).send({ ...PLAN, key: 'PLAN' }).expect(201)).body).id;
    expect(w.problem(await promote(world.owner, { productId: w.productB, fieldId: sameKey }).expect(422))).toMatchObject({ code: 'ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN' });
    expect((await catalogOf(adminB, w.productB)).fields).toEqual([expect.objectContaining({ id: sameKey, scope: 'PRODUCT' })]);
    await w.as(w.http.post(`${productBase(w.productB)}/${sameKey}/archive`), adminB).expect(204);
    expect(w.problem(await promote(world.owner, { productId: w.productB, fieldId: sameKey }).expect(409))).toMatchObject({ code: 'CUSTOM_FIELD_ARCHIVED' });

    const vip = customFieldCreatedSchema.parse((await w.as(w.http.post(productBase(w.productB)), adminB).send({ key: 'vip', label: 'VIP', type: 'CHECKBOX' }).expect(201)).body).id;
    expect(w.problem(await adopt(adminB, w.productB, own).expect(422))).toMatchObject({ code: 'CUSTOM_FIELD_KEY_TAKEN' }); // B still holds the key `PLAN`, archived (ADR-0120 §5 «Unificar» is phase 4)
    await promote(world.owner, { productId: w.productB, fieldId: vip }).expect(201);
    await adopt(adminA, w.productA, vip).expect(204);

    await w.dispatcher.drain();
    const outbox = await w.connection.collection<{ type: string; payload: unknown }>('outbox').find({ type: 'products.organization-custom-field-promoted' }).toArray();
    expect(outbox.map((e) => e.payload)).toEqual([
      { fieldId: own, key: 'plan', productId: w.productA },
      { fieldId: vip, key: 'vip', productId: w.productB },
    ]);
    expect(JSON.stringify(outbox)).not.toContain(SECRET_LABEL);
    const audit = await w.connection.collection<{ facts: unknown }>('audit_entries').find({ eventType: 'products.organization-custom-field-promoted' }).toArray();
    expect(audit.map((e) => e.facts)).toEqual(outbox.map((e) => e.payload));
  });
});
