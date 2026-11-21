import { customFieldCreatedSchema, customFieldsProblemSchema, ticketActivityPageSchema, ticketCustomFieldsSchema, ticketViewSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { AddTopic } from '../src/products/application/add-topic.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { expectOk } from './support/result.js';
import { adminOf, SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_VALUE = 'Canary project the customer typed';
const SECRET_INTERNAL = 'Canary note for agents only';

/**
 * The custom field values of a ticket through the real app (ADR-0118 §3, §6, §10): OpenTicket validates them against the product's catalog and the topic's form,
 * agents and the customer edit them, the history tells each change with its values, and nothing else does: no event metadata, audit entry or notice carries one
 * (golden rule 7).
 */
describe('ticket custom fields through the app: POST /v1/tickets, PUT /v1/tickets/:id/custom-fields and PUT /v1/me/tickets/:id/custom-fields', () => {
  const world = configurationWorld();
  const { w } = world;

  const fields = (productId: string) => `/v1/products/${productId}/custom-fields`;
  const addField = async (admin: Headers, body: object): Promise<string> => customFieldCreatedSchema.parse((await w.as(w.http.post(fields(w.productA)), admin).send(body).expect(201)).body).id;
  const topic = async (name: string): Promise<string> => expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name, parentTopicId: null })).topicId;
  const open = (who: Headers, extra: object) => w.as(w.http.post('/v1/tickets'), who).send({ body: SECRET_BODY, ...extra });
  const editAsAgent = (ticketId: string, who: Headers, values: object) => w.as(w.http.put(`/v1/tickets/${ticketId}/custom-fields`), who).send({ values });
  const editAsCustomer = (who: Headers, ticketId: string, values: object) => w.as(w.http.put(`/v1/me/tickets/${ticketId}/custom-fields`), who).send({ values });

  /** «Incidencia técnica» asks for the project; the platform is a SELECT; the app version appears for the app; a note is for agents only. */
  const form = async () => {
    const admin = await world.productAdminOf(w.productA);
    const incident = await topic('Incidencia técnica');
    const project = await addField(admin, { key: 'project', label: 'Obra', type: 'TEXT' });
    const platform = await addField(admin, { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
    const version = await addField(admin, { key: 'appVersion', label: 'Versión', type: 'TEXT', defaultRule: 'HIDDEN', condition: { fieldId: platform, values: ['app'], raiseTo: 'REQUIRED' } });
    const note = await addField(admin, { key: 'note', label: 'Nota', type: 'TEXT', visibleToCustomer: false });
    await w.as(w.http.put(`/v1/products/${w.productA}/topics/${incident}/field-rules/${project}`), admin).send({ rule: 'REQUIRED' }).expect(204);
    return { incident, project, platform, version, note };
  };

  it('opens a ticket with the values of the form, and refuses one that misses a REQUIRED field or names one it may not, key by key', async () => {
    const { incident, project, platform } = await form();
    const customer = await w.customer();

    const missing = await open(customer, { topicId: incident, customFields: { platform: 'app' } }).expect(422);
    const problem = customFieldsProblemSchema.parse(missing.body);
    expect(problem).toMatchObject({ code: 'CUSTOM_FIELD_INVALID', customFieldErrors: [{ key: 'project', reason: 'REQUIRED' }, { key: 'appVersion', reason: 'REQUIRED' }] });
    expect(problem).not.toHaveProperty('errors');
    const unknown = await open(customer, { topicId: incident, customFields: { project: SECRET_VALUE, ghost: SECRET_VALUE, platform: 'tablet' } }).expect(422);
    expect(customFieldsProblemSchema.parse(unknown.body)).toMatchObject({ code: 'CUSTOM_FIELD_NOT_AVAILABLE', customFieldErrors: [{ key: 'platform', reason: 'NOT_AN_OPTION' }, { key: 'ghost', reason: 'NOT_AVAILABLE' }] });
    expect(JSON.stringify(unknown.body)).not.toContain(SECRET_VALUE);
    expect(w.problem(await open(customer, { customFields: { project: { nested: true } } }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });

    const opened = await open(customer, { topicId: incident, customFields: { project: ` ${SECRET_VALUE} `, platform: 'web' } }).expect(201);
    const ticketId = opened.body.id as string;
    const view = await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200);
    expect(ticketViewSchema.parse(view.body)).toEqual(view.body);
    expect(view.body.customFields).toEqual([
      { fieldId: project, key: 'project', type: 'TEXT', fill: 'MANUAL', value: SECRET_VALUE },
      { fieldId: platform, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'web', label: 'Web' },
    ]);
    // Golden rule 7: the opening event names no value, and so no integration fed by one does.
    expect(JSON.stringify(await w.connection.collection('outbox').find({ 'payload.ticketId': ticketId }).toArray())).not.toContain(SECRET_VALUE);
  });

  it('opens a ticket with a MULTI_SELECT, raises the field its contained option controls, and lets the customer change and clear it (Q8)', async () => {
    const admin = await world.productAdminOf(w.productA);
    const modules = await addField(admin, { key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }] });
    await addField(admin, { key: 'sheet', label: 'Lámina', type: 'TEXT', defaultRule: 'HIDDEN', condition: { fieldId: modules, values: ['planos'], raiseTo: 'REQUIRED' } });
    const customer = await w.customer();

    expect(customFieldsProblemSchema.parse((await open(customer, { customFields: { modules: ['costos', 'planos'] } }).expect(422)).body).customFieldErrors).toEqual([{ key: 'sheet', reason: 'REQUIRED' }]);
    expect(customFieldsProblemSchema.parse((await open(customer, { customFields: { modules: [] } }).expect(422)).body).customFieldErrors).toEqual([{ key: 'modules', reason: 'EMPTY' }]);
    const ticketId = (await open(customer, { customFields: { modules: ['costos', 'planos'], sheet: 'A-101' } }).expect(201)).body.id as string;
    const view = ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
    expect(view.customFields?.find((v) => v.key === 'modules')).toEqual({ fieldId: modules, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['costos', 'planos'], label: ['Costos', 'Planos'] });

    // Without «Planos» the sheet hides again: its value is kept, and it takes no change while hidden (§6).
    const changed = ticketCustomFieldsSchema.parse((await editAsCustomer(customer, ticketId, { modules: ['costos'] }).expect(200)).body);
    expect(changed.customFields.find((v) => v.key === 'modules')?.value).toEqual(['costos']);
    const cleared = ticketCustomFieldsSchema.parse((await editAsAgent(ticketId, w.agent(w.ada), { modules: null }).expect(200)).body);
    expect(cleared.customFields.map((v) => v.key)).toEqual(['sheet']);
  });

  it('lets an agent of the product edit the values, tells the history with the values, and keeps them out of the audit trail', async () => {
    const { incident, note } = await form();
    const ticketId = (await open(await w.customer(), { topicId: incident, customFields: { project: 'Las Condes' } }).expect(201)).body.id as string;

    const edited = await editAsAgent(ticketId, w.agent(w.grace), { note: SECRET_INTERNAL, project: SECRET_VALUE }).expect(200); // a specialist with a role in the product, as for the topic
    expect(ticketCustomFieldsSchema.parse(edited.body).customFields.map((v) => v.key)).toEqual(['project', 'note']);
    expect(customFieldsProblemSchema.parse((await editAsAgent(ticketId, w.agent(w.ada), { project: null }).expect(422)).body)).toMatchObject({ code: 'CUSTOM_FIELD_INVALID', customFieldErrors: [{ key: 'project', reason: 'REQUIRED' }] });
    expect(w.problem(await editAsAgent(ticketId, w.agent(w.ada), { appVersion: '1' }).expect(422))).toMatchObject({ code: 'CUSTOM_FIELD_NOT_AVAILABLE' });
    await editAsAgent(ticketId, w.agent(w.bob), { note: 'x' }).expect(404); // an agent of another product
    await editAsAgent(ticketId, await w.customer(), { note: 'x' }).expect(401); // the agents' route

    await w.dispatcher.drain();
    const history = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body);
    expect(history.items.filter((item) => item.type === 'CUSTOM_FIELDS_CHANGED')).toEqual([
      expect.objectContaining({
        actor: { type: 'AGENT', id: w.grace },
        changes: [
          { fieldId: expect.any(String) as unknown, key: 'project', from: { value: 'Las Condes' }, to: { value: SECRET_VALUE } },
          { fieldId: note, key: 'note', from: null, to: { value: SECRET_INTERNAL } },
        ],
      }),
    ]);
    const trail = await w.audit.listByAggregate('Ticket', ticketId);
    expect(trail.map((e) => e.eventType)).toContain('ticketing.ticket-custom-fields-changed');
    expect(JSON.stringify(trail)).not.toContain(SECRET_VALUE);
    expect(JSON.stringify(trail)).not.toContain(SECRET_INTERNAL);
  });

  it('lets the customer edit the fields visible to them and tells the assignee, without a word of the values', async () => {
    const { incident, project, platform } = await form();
    const ticketId = (await open(await w.customer(), { topicId: incident, customFields: { project: 'Las Condes' } }).expect(201)).body.id as string;
    await editAsAgent(ticketId, w.agent(w.ada), { note: SECRET_INTERNAL }).expect(200);
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    await w.dispatcher.drain();
    await w.connection.collection('agent_notifications').deleteMany({});

    const edited = await editAsCustomer(await w.customer(), ticketId, { project: SECRET_VALUE, platform: 'app', appVersion: '4.2.1' }).expect(200);
    expect(ticketCustomFieldsSchema.parse(edited.body).customFields).toEqual([
      { fieldId: project, key: 'project', type: 'TEXT', fill: 'MANUAL', value: SECRET_VALUE },
      { fieldId: platform, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
      expect.objectContaining({ key: 'appVersion', value: '4.2.1' }),
    ]);
    expect(customFieldsProblemSchema.parse((await editAsCustomer(await w.customer(), ticketId, { note: 'mine' }).expect(422)).body)).toMatchObject({ code: 'CUSTOM_FIELD_NOT_AVAILABLE', customFieldErrors: [{ key: 'note', reason: 'NOT_AVAILABLE' }] });
    const mine = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
    const view = ticketViewSchema.parse(mine.body);
    expect(view.viewer === 'CONTACT' ? view.customFields?.map((v) => v.key) : undefined).toEqual(['project', 'platform', 'appVersion']);
    expect(JSON.stringify(mine.body)).not.toContain(SECRET_INTERNAL);

    await w.dispatcher.drain();
    const notices = await w.connection.collection('agent_notifications').find({}).toArray();
    expect(notices.map((doc) => [fromBinary(doc['recipientId'] as never), doc['kind'] as unknown])).toEqual([[w.ada, 'CUSTOMER_FIELDS_CHANGED']]);
    expect(JSON.stringify(notices)).not.toContain(SECRET_VALUE);
    await w.as(w.http.put(`/v1/me/tickets/${ticketId}/custom-fields`), w.agent(w.ada)).send({ values: {} }).expect(401); // the customers' route
  });

  // ADR-0118 §10: the customer's view says which fields they may edit and how, empty ones included, so the widget labels and edits them; never an agents' field.
  it("tells the customer the fields they may edit, empty ones included, and never one for agents only or hidden for the topic", async () => {
    const { incident, project, platform } = await form();
    const ticketId = (await open(await w.customer(), { topicId: incident, customFields: { project: 'Las Condes' } }).expect(201)).body.id as string;
    await editAsAgent(ticketId, w.agent(w.ada), { note: SECRET_INTERNAL }).expect(200);
    const view = ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body);
    expect(view.viewer).toBe('CONTACT');
    if (view.viewer !== 'CONTACT') return;
    expect(view.editableCustomFields).toEqual([
      { fieldId: project, key: 'project', label: 'Obra', help: null, type: 'TEXT', options: [], required: true },
      { fieldId: platform, key: 'platform', label: 'Plataforma', help: null, type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }], required: false },
    ]);
    expect(JSON.stringify(view)).not.toContain('Nota');
    expect(JSON.stringify(view)).not.toContain(SECRET_INTERNAL);
    const agentView = ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
    expect(Object.keys(agentView)).not.toContain('editableCustomFields');
  });

  it('refuses the customer while the ticket is discarded, without saying why, and another customer\'s ticket is not found', async () => {
    const { incident } = await form();
    const ticketId = (await open(await w.customer(), { topicId: incident, customFields: { project: 'Las Condes' } }).expect(201)).body.id as string;
    await editAsCustomer(await w.customer(), '00000000-0000-7000-8000-0000000000ee', { project: 'x' }).expect(404);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    const refused = await editAsCustomer(await w.customer(), ticketId, { project: 'Ñuñoa' }).expect(409);
    expect(w.problem(refused)).toMatchObject({ code: 'CUSTOM_FIELDS_NOT_EDITABLE' });
    expect(refused.body).not.toHaveProperty('reason');
  });

  // ADR-0118 §7: a HOST value is one of the options the verified token of the same request signed, with the token's label; a product's backend and an agent give
  // { value, label }. The options are data: they never reach the contact nor change who the customer is.
  describe('HOST values', () => {
    const options = [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }];
    const signed = () => w.customer({ tasuke_fields: { workSite: { options } } });
    const hostField = async () => addField(await world.productAdminOf(w.productA), { key: 'workSite', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
    const valuesOf = async (ticketId: string) => ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).customFields;

    it("opens a customer's ticket with an option of the token, labelled by the token, and refuses one the token does not bring", async () => {
      const work = await hostField();
      const refused = await open(await signed(), { customFields: { workSite: 'prj_999' } }).expect(422);
      expect(customFieldsProblemSchema.parse(refused.body)).toMatchObject({ code: 'CUSTOM_FIELD_INVALID', customFieldErrors: [{ key: 'workSite', reason: 'NOT_AN_OPTION' }] });
      const forged = await open(await signed(), { customFields: { workSite: { value: 'prj_123', label: 'Obra falsa' } } }).expect(422);
      expect(customFieldsProblemSchema.parse(forged.body).customFieldErrors).toEqual([{ key: 'workSite', reason: 'TYPE' }]);

      const ticketId = (await open(await signed(), { customFields: { workSite: 'prj_456' } }).expect(201)).body.id as string;
      expect(await valuesOf(ticketId)).toEqual([{ fieldId: work, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_456', label: 'Edificio Ñuñoa' }]);
      // §7: without options in the token, the REQUIRED HOST field is not asked for.
      await open(await w.customer(), {}).expect(201);
    });

    it('takes { value, label } from a product backend, and lets an agent correct it; the customer edits within the token of the request', async () => {
      const work = await hostField();
      const service = w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA));
      const ticketId = (await service.send({ body: SECRET_BODY, requester: { email: 'jane.doe@acme.example.com' }, customFields: { workSite: { value: 'prj_9', label: 'Obra Nueva' } } }).expect(201)).body.id as string;
      expect(await valuesOf(ticketId)).toEqual([{ fieldId: work, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_9', label: 'Obra Nueva' }]);
      const tooLong = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: 'jane.doe@acme.example.com' }, customFields: { workSite: { value: 'prj_9', label: 'l'.repeat(121) } } }).expect(422);
      expect(customFieldsProblemSchema.parse(tooLong.body).customFieldErrors).toEqual([{ key: 'workSite', reason: 'TOO_LONG' }]);

      const corrected = await editAsAgent(ticketId, w.agent(w.ada), { workSite: { value: 'prj_9', label: 'Obra Nueva (norte)' } }).expect(200);
      expect(ticketCustomFieldsSchema.parse(corrected.body).customFields).toEqual([{ fieldId: work, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_9', label: 'Obra Nueva (norte)' }]);
      expect(customFieldsProblemSchema.parse((await editAsAgent(ticketId, w.agent(w.ada), { workSite: 'prj_9' }).expect(422)).body).customFieldErrors).toEqual([{ key: 'workSite', reason: 'TYPE' }]);

      const mine = (await open(await signed(), { customFields: { workSite: 'prj_123' } }).expect(201)).body.id as string;
      const view = ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${mine}`), await signed()).expect(200)).body);
      if (view.viewer !== 'CONTACT') throw new Error('a customer reads the customer view');
      expect(view.editableCustomFields).toEqual([{ fieldId: work, key: 'workSite', label: 'Obra', help: null, type: 'SELECT', options, required: true }]);
      const edited = await editAsCustomer(await signed(), mine, { workSite: 'prj_456' }).expect(200);
      expect(ticketCustomFieldsSchema.parse(edited.body).customFields).toMatchObject([{ value: 'prj_456', label: 'Edificio Ñuñoa' }]);
      expect(customFieldsProblemSchema.parse((await editAsCustomer(await w.customer(), mine, { workSite: 'prj_123' }).expect(422)).body).customFieldErrors).toEqual([{ key: 'workSite', reason: 'NOT_AVAILABLE' }]);
    });
  });

  // ADR-0118 §8: CONTEXT values are kept only for declared fields, through the channel of their trust, and only agents read them, never editing them.
  describe('CONTEXT values', () => {
    const SECRET_CONTEXT = 'Canary build the page sent';
    const contextFields = async () => {
      const admin = await world.productAdminOf(w.productA);
      const build = await addField(admin, { key: 'appBuild', label: 'Build', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false });
      const plan = await addField(admin, { key: 'plan', label: 'Plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false, options: [{ value: 'pro', label: 'Pro' }, { value: 'free', label: 'Gratis' }] });
      return { build, plan };
    };

    it('keeps the widget\'s PAGE context and the token\'s TOKEN context, drops the rest, and shows them to agents only, who cannot edit them', async () => {
      const { build, plan } = await contextFields();
      const customer = await w.customer({ tasuke_context: { plan: 'free', appBuild: 'from-the-token' } });
      const opened = await open(customer, { context: { appBuild: SECRET_CONTEXT, plan: 'pro', ghost: 'x', seats: 3 } }).expect(201);
      const ticketId = opened.body.id as string;

      const agentView = ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
      expect(agentView.customFields).toEqual([
        { fieldId: build, key: 'appBuild', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: SECRET_CONTEXT },
        { fieldId: plan, key: 'plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', value: 'free', label: 'Gratis' },
      ]);
      const customerView = await w.as(w.http.get(`/v1/tickets/${ticketId}`), customer).expect(200);
      expect(JSON.stringify(customerView.body)).not.toMatch(new RegExp(`${SECRET_CONTEXT}|${build}|${plan}|"trust"|CONTEXT`));

      expect(customFieldsProblemSchema.parse((await editAsAgent(ticketId, w.agent(w.ada), { appBuild: 'x' }).expect(422)).body).customFieldErrors).toEqual([{ key: 'appBuild', reason: 'NOT_AVAILABLE' }]);
      expect(customFieldsProblemSchema.parse((await editAsCustomer(customer, ticketId, { plan: 'pro' }).expect(422)).body).customFieldErrors).toEqual([{ key: 'plan', reason: 'NOT_AVAILABLE' }]);
      expect(JSON.stringify(await w.connection.collection('outbox').find({ 'payload.ticketId': ticketId }).toArray())).not.toContain(SECRET_CONTEXT);
    });

    it('takes both trusts from a product backend with an API key, and never refuses a ticket for its context', async () => {
      const { build, plan } = await contextFields();
      const service = () => w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA));
      const ticketId = (await service().send({ body: SECRET_BODY, requester: { email: 'jane.doe@acme.example.com' }, context: { appBuild: '4.2.1', plan: 'pro' } }).expect(201)).body.id as string;
      expect(ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).customFields).toEqual([
        { fieldId: build, key: 'appBuild', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: '4.2.1' },
        { fieldId: plan, key: 'plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', value: 'pro', label: 'Pro' },
      ]);
      const dropped = (await open(await w.customer(), { context: { appBuild: 'x'.repeat(201), plan: 'enterprise', 'not a key': true, empty: null } }).expect(201)).body.id as string;
      expect(ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${dropped}`), w.agent(w.ada)).expect(200)).body).customFields).toEqual([]);
    });
  });
});
