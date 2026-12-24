import { customerFormSchema, customFieldCatalogSchema, customFieldCreatedSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { AddTopic } from '../src/products/application/add-topic.js';
import { configurationWorld } from './support/configuration-world.js';
import { expectOk } from './support/result.js';
import { adminOf } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_LABEL = 'Secret field label';

/**
 * The custom fields of a product through the real app (ADR-0118 §2, §4, §9-§10): the PRODUCT_ADMIN writes the catalog and the topic rules, any member reads it, and the
 * customer's widget reads the form of its product, or a group's widget that of the alias's product. The guard only authenticates; the use cases authorize (golden rule 9).
 */
describe('custom fields through the app: /v1/products/:productId/custom-fields and /v1/me/form', () => {
  const world = configurationWorld();
  const { w } = world;

  const base = (productId: string) => `/v1/products/${productId}/custom-fields`;
  const add = (who: Headers, productId: string, body: unknown) => w.as(w.http.post(base(productId)), who).send(body as object);
  const read = (who: Headers, productId: string) => w.as(w.http.get(base(productId)), who);
  const topic = async (name: string, parentTopicId: string | null = null): Promise<string> =>
    expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name, parentTopicId })).topicId;

  it('lets the PRODUCT_ADMIN build a form: fields, a condition, order, topic rules, archive and restore', async () => {
    const admin = await world.productAdminOf(w.productA);
    const incident = await topic('Incidencia técnica');
    const login = await topic('Login', incident);

    const platform = customFieldCreatedSchema.parse(
      (await add(admin, w.productA, { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] }).expect(201)).body,
    ).id;
    const version = customFieldCreatedSchema.parse(
      (await add(admin, w.productA, { key: 'appVersion', label: SECRET_LABEL, type: 'TEXT', defaultRule: 'HIDDEN', condition: { fieldId: platform, values: ['app'], raiseTo: 'REQUIRED' } }).expect(201)).body,
    ).id;
    await w.as(w.http.put(`${base(w.productA)}/order`), admin).send({ fieldIds: [version, platform] }).expect(204);
    await w
      .as(w.http.put(`${base(w.productA)}/${platform}`), admin)
      .send({ label: 'Plataforma', help: 'Dónde ocurre', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App' }], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null })
      .expect(204);
    await w.as(w.http.put(`/v1/products/${w.productA}/topics/${incident}/field-rules/${platform}`), admin).send({ rule: 'REQUIRED' }).expect(204);
    await w.as(w.http.put(`/v1/products/${w.productA}/topics/${login}/field-rules/${platform}`), admin).send({ rule: 'HIDDEN' }).expect(204);
    await w.as(w.http.delete(`/v1/products/${w.productA}/topics/${login}/field-rules/${platform}`), admin).expect(204);

    const res = await read(admin, w.productA).expect(200);
    expect(customFieldCatalogSchema.parse(res.body)).toEqual(res.body);
    const catalog = customFieldCatalogSchema.parse(res.body);
    expect(catalog.fields.map((f) => [f.key, f.archived])).toEqual([['appVersion', false], ['platform', false]]);
    expect(catalog.fields[1]).toMatchObject({ help: 'Dónde ocurre', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App' }] });
    expect(catalog.fields.map((f) => [f.source, f.trust])).toEqual([['STATIC', null], ['STATIC', null]]);
    expect(catalog.topicRules).toEqual([{ topicId: incident, fieldId: platform, rule: 'REQUIRED' }]);
    expect(JSON.stringify(res.body)).not.toContain('version"');

    // The controller cannot go while the version depends on it; the dependent can, and then the controller, which drops its rule from the topic.
    const refused = await w.as(w.http.post(`${base(w.productA)}/${platform}/archive`), admin).expect(409);
    expect(w.problem(refused)).toMatchObject({ code: 'CUSTOM_FIELD_CONTROLS_OTHERS' });
    expect((refused.body as { dependentFieldId: string }).dependentFieldId).toBe(version);
    await w.as(w.http.post(`${base(w.productA)}/${version}/archive`), admin).expect(204);
    await w.as(w.http.post(`${base(w.productA)}/${platform}/archive`), admin).expect(204);
    expect(customFieldCatalogSchema.parse((await read(admin, w.productA).expect(200)).body).topicRules).toEqual([]);
    await w.as(w.http.post(`${base(w.productA)}/${platform}/restore`), admin).expect(204);

    // Labels are free text: they never reach the outbox, hence the audit trail.
    await w.dispatcher.drain();
    const outbox = await w.connection.collection('outbox').find({ type: { $regex: '^products\\.(custom-field|topic-field)' } }).toArray();
    expect(outbox.length).toBeGreaterThanOrEqual(8);
    expect(JSON.stringify(outbox)).not.toContain(SECRET_LABEL);
  });

  it('answers validation and domain refusals as problems that name fields, never values', async () => {
    const admin = await world.productAdminOf(w.productA);
    await add(admin, w.productA, { key: 'projectId', label: 'Obra', type: 'TEXT' }).expect(201);
    expect(w.problem(await add(admin, w.productA, { key: 'PROJECTID', label: 'Obra', type: 'TEXT' }).expect(422))).toMatchObject({ code: 'CUSTOM_FIELD_KEY_TAKEN', field: 'key' });
    // ADR-0118 §2, §8: a CONTEXT field needs its trust and is never visible to the customer; a HOST source is for a SELECT only.
    expect(w.problem(await add(admin, w.productA, { key: 'ctx', label: 'Contexto', type: 'TEXT', fill: 'CONTEXT' }).expect(422))).toMatchObject({ code: 'INVALID_CUSTOM_FIELD_DATA', field: 'trust' });
    expect(w.problem(await add(admin, w.productA, { key: 'ctx', label: 'Contexto', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: true }).expect(422))).toMatchObject({ code: 'INVALID_CUSTOM_FIELD_DATA', field: 'visibleToCustomer' });
    expect(w.problem(await add(admin, w.productA, { key: 'project', label: 'Obra', type: 'TEXT', source: 'HOST' }).expect(422))).toMatchObject({ code: 'INVALID_CUSTOM_FIELD_DATA', field: 'source' });
    expect(w.problem(await add(admin, w.productA, { key: 'plan', label: 'Plan', type: 'TEXT', trust: 'TOKEN' }).expect(422))).toMatchObject({ code: 'INVALID_CUSTOM_FIELD_DATA', field: 'trust' });
    // ADR-0118 Q8: a MULTI_SELECT is never CONTEXT.
    expect(w.problem(await add(admin, w.productA, { key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', fill: 'CONTEXT', trust: 'TOKEN', options: [{ value: 'a', label: 'A' }] }).expect(422))).toMatchObject({ code: 'INVALID_CUSTOM_FIELD_DATA', field: 'type' });
    expect(w.problem(await add(admin, w.productA, { key: '1bad', label: 'Mal', type: 'TEXT' }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(w.problem(await w.as(w.http.post(`${base(w.productA)}/00000000-0000-7000-8000-0000000000ee/archive`), admin).expect(404))).toMatchObject({ code: 'CUSTOM_FIELD_NOT_FOUND' });
  });

  it('adds SUGGESTED, HOST and CONTEXT fields, answers their fill, source and trust, keeps them fixed and refuses topic rules on CONTEXT (ADR-0118 §2, §4, §7, §8)', async () => {
    const admin = await world.productAdminOf(w.productA);
    const incident = await topic('Incidencia técnica');
    const created = async (body: Record<string, unknown>): Promise<string> => customFieldCreatedSchema.parse((await add(admin, w.productA, body).expect(201)).body).id;
    const project = await created({ key: 'projectId', label: 'Obra', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST', defaultRule: 'REQUIRED' });
    const plan = await created({ key: 'plan', label: 'Plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', options: [{ value: 'pro', label: 'Pro' }] });
    const appVersion = await created({ key: 'appVersion', label: 'Versión', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', sharedWithIntegrations: true });

    const catalog = customFieldCatalogSchema.parse((await read(admin, w.productA).expect(200)).body);
    expect(catalog.fields.map((f) => [f.key, f.fill, f.source, f.trust, f.visibleToCustomer, f.options.length])).toEqual([
      ['projectId', 'SUGGESTED', 'HOST', null, true, 0],
      ['plan', 'CONTEXT', 'STATIC', 'TOKEN', false, 1],
      ['appVersion', 'CONTEXT', 'STATIC', 'PAGE', false, 0],
    ]);

    // Fill, source and trust are not members of a change: a PUT that names one is refused by the schema.
    const unchanged = { label: 'Versión', help: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: false, sharedWithIntegrations: true, condition: null };
    expect(w.problem(await w.as(w.http.put(`${base(w.productA)}/${appVersion}`), admin).send({ ...unchanged, trust: 'TOKEN' }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(w.problem(await w.as(w.http.put(`${base(w.productA)}/${appVersion}`), admin).send({ ...unchanged, visibleToCustomer: true }).expect(422))).toMatchObject({ code: 'INVALID_CUSTOM_FIELD_DATA', field: 'visibleToCustomer' });
    await w.as(w.http.put(`${base(w.productA)}/${appVersion}`), admin).send({ ...unchanged, label: 'Versión de la app' }).expect(204);

    // A HOST SELECT cannot decide another field, nor can a CONTEXT field; a CONTEXT field takes no condition and no topic rule.
    expect(w.problem(await add(admin, w.productA, { key: 'a', label: 'A', type: 'TEXT', condition: { fieldId: project, values: ['x'], raiseTo: 'REQUIRED' } }).expect(422))).toMatchObject({ code: 'CUSTOM_FIELD_CONDITION_INVALID', reason: 'CONTROLLER_TYPE' });
    expect(w.problem(await add(admin, w.productA, { key: 'b', label: 'B', type: 'TEXT', condition: { fieldId: plan, values: ['pro'], raiseTo: 'REQUIRED' } }).expect(422))).toMatchObject({ code: 'CUSTOM_FIELD_CONDITION_INVALID', reason: 'CONTROLLER_NOT_AVAILABLE' });
    expect(w.problem(await w.as(w.http.put(`/v1/products/${w.productA}/topics/${incident}/field-rules/${plan}`), admin).send({ rule: 'REQUIRED' }).expect(422))).toMatchObject({ code: 'INVALID_CUSTOM_FIELD_DATA', field: 'fill' });
    await w.as(w.http.put(`/v1/products/${w.productA}/topics/${incident}/field-rules/${project}`), admin).send({ rule: 'HIDDEN' }).expect(204);

    // The added events carry the closed sets, and so does the audit trail; never a key, a label or an option.
    await w.dispatcher.drain();
    const added = await w.connection.collection('outbox').find({ type: 'products.custom-field-added' }).toArray();
    expect(added.map((e) => (e as unknown as { payload: Record<string, unknown> }).payload)).toEqual(
      expect.arrayContaining([expect.objectContaining({ fieldId: plan, fieldType: 'SELECT', fill: 'CONTEXT', source: 'STATIC', trust: 'TOKEN' })]),
    );
    const audit = (await w.audit.listByAggregate('CustomFieldCatalog', w.productA)).filter((e) => e.eventType === 'products.custom-field-added');
    expect(audit.map((e) => e.facts)).toEqual(
      expect.arrayContaining([{ productId: w.productA, fieldId: project, fieldType: 'SELECT', fill: 'SUGGESTED', source: 'HOST', trust: null }]),
    );
    expect(JSON.stringify([added, audit])).not.toContain('Versión');
  });

  it('lets any member read the catalog and refuses writes to anybody but the PRODUCT_ADMIN of the product', async () => {
    const res = await read(w.agent(w.ada), w.productA).expect(200);
    expect(res.body).toEqual({ productId: w.productA, maxActiveFields: 20, fields: [], topicRules: [] });
    for (const who of await world.notMembersOfA()) await read(who, w.productA).expect(403);
    for (const who of await world.notAdminsOfA()) {
      expect(w.problem(await add(who, w.productA, { key: 'a', label: 'A', type: 'TEXT' }).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    }
    await w.http.get(base(w.productA)).expect(401);
  });

  describe('the customer form (GET /v1/me/form)', () => {
    it('answers the active MANUAL fields and the rules of active topics of the product of the token, as the schema says', async () => {
      const admin = await world.productAdminOf(w.productA);
      const incident = await topic('Incidencia técnica');
      const field = customFieldCreatedSchema.parse((await add(admin, w.productA, { key: 'projectId', label: 'Obra', type: 'TEXT', sharedWithIntegrations: true }).expect(201)).body).id;
      const gone = customFieldCreatedSchema.parse((await add(admin, w.productA, { key: 'gone', label: 'Archivado', type: 'TEXT' }).expect(201)).body).id;
      await w.as(w.http.post(`${base(w.productA)}/${gone}/archive`), admin).expect(204);
      await w.as(w.http.put(`/v1/products/${w.productA}/topics/${incident}/field-rules/${field}`), admin).send({ rule: 'REQUIRED' }).expect(204);
      await add(await world.productAdminOf(w.productB), w.productB, { key: 'other', label: 'De otro producto', type: 'TEXT' }).expect(201);

      const res = await w.as(w.http.get('/v1/me/form'), await w.customer()).expect(200);
      expect(customerFormSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({
        fields: [{ id: field, key: 'projectId', label: 'Obra', help: null, type: 'TEXT', fill: 'MANUAL', source: 'STATIC', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, condition: null }],
        topics: [{ topicId: incident, parentTopicId: null, fieldRules: [{ fieldId: field, rule: 'REQUIRED' }] }],
        suggestsArticles: false, // ADR-0170 §4: off until the product turns it on
      });
    });

    // ADR-0118 §7, §8: a HOST field carries the options the verified token of THIS request signed (never the widget's), and is left out without them; a SUGGESTED
    // field is shown like a MANUAL one; a CONTEXT field never reaches the customer.
    it('answers HOST options from the token of the request, leaves a HOST field out without them, and never shows a CONTEXT field', async () => {
      const admin = await world.productAdminOf(w.productA);
      const site = customFieldCreatedSchema.parse((await add(admin, w.productA, { key: 'site', label: 'Sitio', type: 'TEXT', fill: 'SUGGESTED' }).expect(201)).body).id;
      const work = customFieldCreatedSchema.parse((await add(admin, w.productA, { key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' }).expect(201)).body).id;
      const build = customFieldCreatedSchema.parse((await add(admin, w.productA, { key: 'appBuild', label: 'Build', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false }).expect(201)).body).id;
      const options = [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }];

      const signed = await w.as(w.http.get('/v1/me/form'), await w.customer({ tasuke_fields: { projectId: { options } }, tasuke_context: { appBuild: '4.2.1' } })).expect(200);
      const body = customerFormSchema.parse(signed.body);
      expect(body.fields.map((f) => [f.id, f.fill, f.source, f.options])).toEqual([[site, 'SUGGESTED', 'STATIC', []], [work, 'MANUAL', 'HOST', options]]);
      expect(JSON.stringify(signed.body)).not.toMatch(new RegExp(`${build}|4\\.2\\.1`));

      for (const claims of [{}, { tasuke_fields: { projectId: { options: [] } } }, { tasuke_fields: { other: { options } } }]) {
        const plain = await w.as(w.http.get('/v1/me/form'), await w.customer(claims)).expect(200);
        expect(customerFormSchema.parse(plain.body).fields.map((f) => f.id)).toEqual([site]);
      }
    });

    it("gives a group's customer the HOST options of the group's token, by flat key (Q3)", async () => {
      const group = await w.group();
      const { aliasId } = await w.groupAlias(group, w.productA, 'Incidencia técnica');
      const work = customFieldCreatedSchema.parse((await add(await world.productAdminOf(w.productA), w.productA, { key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST' }).expect(201)).body).id;
      const options = [{ value: 'prj_123', label: 'Obra Las Condes' }];
      const res = await w.as(w.http.get('/v1/me/form').query({ aliasId }), await w.groupCustomer(group, { tasuke_fields: { projectId: { options } } })).expect(200);
      expect(customerFormSchema.parse(res.body).fields).toMatchObject([{ id: work, source: 'HOST', options }]);
    });

    it('is the customers\' only: an agent, a service or nobody gets 401, and a group\'s customer that names no alias 422', async () => {
      await w.as(w.http.get('/v1/me/form'), w.agent(w.ada)).expect(401);
      await w.as(w.http.get('/v1/me/form'), w.service(w.serviceKeyA)).expect(401);
      await w.http.get('/v1/me/form').expect(401);
      const group = await w.group();
      expect(w.problem(await w.as(w.http.get('/v1/me/form'), await w.groupCustomer(group)).expect(422))).toMatchObject({ code: 'CUSTOMER_FORM_REQUIRES_ALIAS' });
    });

    // ADR-0118 §10 over ADR-0116 §9: a group's widget reads the form of the product of the alias the customer chose, never learning the product.
    it("answers a group's customer the form of the alias's product, with only the topics under the alias", async () => {
      const group = await w.group();
      const { aliasId, topicId } = await w.groupAlias(group, w.productA, 'Incidencia técnica');
      const sub = await topic('Login', topicId);
      const elsewhere = await topic('Facturación');
      const field = customFieldCreatedSchema.parse((await add(await world.productAdminOf(w.productA), w.productA, { key: 'projectId', label: 'Obra', type: 'TEXT' }).expect(201)).body).id;

      const res = await w.as(w.http.get('/v1/me/form').query({ aliasId }), await w.groupCustomer(group)).expect(200);
      const body = customerFormSchema.parse(res.body);
      expect(body).toEqual(res.body);
      expect(body.fields.map((f) => f.id)).toEqual([field]);
      expect(body.topics.map((t) => t.topicId).sort()).toEqual([topicId, sub].sort());
      expect(JSON.stringify(res.body)).not.toContain(elsewhere);
      expect(JSON.stringify(res.body)).not.toContain(w.productA);
    });

    it("refuses with 422 ALIAS_NOT_AVAILABLE another group's alias, an unknown one and any alias sent through a product's widget; an unknown query member is refused by the schema", async () => {
      const [mine, other] = [await w.group(), await w.group()];
      const { aliasId: foreign } = await w.groupAlias(other, w.productA, 'De otro portal');
      const { aliasId: own } = await w.groupAlias(mine, w.productA, 'Del portal');
      const customer = await w.groupCustomer(mine);
      for (const aliasId of [foreign, '00000000-0000-7000-8000-0000000000e1', 'not-an-id']) {
        expect(w.problem(await w.as(w.http.get('/v1/me/form').query({ aliasId }), customer).expect(422))).toMatchObject({ code: 'ALIAS_NOT_AVAILABLE' });
      }
      expect(w.problem(await w.as(w.http.get('/v1/me/form').query({ aliasId: own }), await w.customer()).expect(422))).toMatchObject({ code: 'ALIAS_NOT_AVAILABLE' });
      expect(w.problem(await w.as(w.http.get('/v1/me/form').query({ productId: w.productA }), await w.customer()).expect(422)).code).not.toBe('ALIAS_NOT_AVAILABLE');
    });
  });
});
