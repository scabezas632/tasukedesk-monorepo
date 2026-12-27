import { bulletinSchema, customerBulletinListSchema, meSchema } from '@tasuke/contracts';
import type { BulletinAudience, ComponentWidgetRef, CustomerBulletin } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * What the customers read of the bulletins through the real app (ADR-0173 §3, §4): only those of the systems their widget shows. In the installation the products are teams
 * that attend, not systems, so nothing here goes by the product of a ticket. Between organizations: `cross-tenant-routes`.
 */
describe('bulletins for the customers: GET /v1/me/bulletins', () => {
  const world = configurationWorld();
  const { w } = world;
  const path = '/v1/me/bulletins';

  beforeEach(async () => {
    await Promise.all(['service_catalogs', 'bulletins'].map((name) => w.connection.collection(name).deleteMany({})));
  });

  const post = async (route: string, body: object, status = 201) => (await w.as(w.http.post(route), world.owner).send(body).expect(status)).body as { id: string };
  /** A group of components with one in it, seen only in these widgets. */
  const system = async (name: string, ...widgets: ComponentWidgetRef[]): Promise<string> => {
    const { id: groupId } = await post('/v1/component-groups', { name, visibility: { kind: 'SOME', widgets } });
    return (await post('/v1/service-components', { name: `Ingreso a ${name}`, groupId })).id;
  };
  const draftFor = async (audience: BulletinAudience, title: string, ...components: string[]): Promise<string> =>
    (await post('/v1/bulletins', { kind: 'INCIDENT', title, components: components.map((componentId) => ({ componentId, impact: 'DOWN' })), audience, startedAt: null, stage: 'INVESTIGATING', text: `${title}: lo revisamos.` })).id;
  const draft = (title: string, ...components: string[]) => draftFor({ kind: 'ALL' }, title, ...components);
  const publish = async (id: string): Promise<string> => {
    await post(`/v1/bulletins/${id}/publish`, { expectedVersion: 1 }, 200);
    return id;
  };
  const incident = async (title: string, ...components: string[]) => publish(await draft(title, ...components));
  const seenBy = async (who: Headers): Promise<CustomerBulletin[]> => customerBulletinListSchema.parse((await w.as(w.http.get(path), who).expect(200)).body).items;
  const titles = async (who: Headers) => (await seenBy(who)).map((b) => b.title);

  it('shows each widget the incidents of its own systems, whatever the request names', async () => {
    const suite = await w.group();
    await w.groupAlias(suite, w.productA, 'Algo no funciona');
    const builder = await system('iBuilder', { kind: 'PRODUCT_GROUP', id: suite });
    const agile = await system('Agilice', { kind: 'PRODUCT', id: w.productB });
    await incident('Falla iBuilder', builder);
    await incident('Falla Agilice', agile);
    await incident('Falla de los dos', builder, agile);
    await draft('Sin publicar', builder, agile);
    const [inSuite, inB, inA] = [await w.groupCustomer(suite), await w.customer({}, w.productB, 'B'), await w.customer()];
    expect(await titles(inSuite)).toEqual(['Falla de los dos', 'Falla iBuilder']);
    expect(await titles(inB)).toEqual(['Falla de los dos', 'Falla Agilice']);
    // Product A is a member of the group, and its own widget is another: it shows neither system.
    expect(await titles(inA)).toEqual([]);
    const [shared] = await seenBy(inSuite);
    expect(shared?.components).toEqual([{ name: 'Ingreso a iBuilder', groupName: null, impact: 'DOWN' }]);
    const body = JSON.stringify((await w.as(w.http.get(path), inSuite).expect(200)).body);
    for (const secret of ['Agilice', suite, w.productA, w.productB, w.root]) expect(body, secret).not.toContain(secret);
    // The widget is the token's: naming another one changes nothing.
    await w.as(w.http.get(`${path}?productId=${w.productB}&groupId=${suite}`), inA).expect(200, { items: [] });
  });

  // ADR-0173 §2: the company is the one Tasuke has of the contact, and nothing that the request names changes it.
  it('shows what is for some companies only to the contacts of those companies', async () => {
    const [north, south] = [(await post('/v1/companies', { name: 'Norte' })).id, (await post('/v1/companies', { name: 'Sur' })).id];
    const login = await system('iBuilder', { kind: 'PRODUCT', id: w.productA });
    await incident('Para todas', login);
    await publish(await draftFor({ kind: 'SOME', companyIds: [north] }, 'Solo Norte', login));
    const person = (sub: string, claims: object = {}) => w.customer({ sub, email: `${sub}@example.test`, ...claims });
    expect(await titles(await person('ana', { company: 'Norte' }))).toEqual(['Solo Norte', 'Para todas']);
    const others = [await person('beto', { company: 'Sur' }), await person('carla'), await person('dora', { company: 'Nobody registered it', companyScope: true })];
    for (const who of others) expect(await titles(who)).toEqual(['Para todas']);
    expect(customerBulletinListSchema.parse((await w.as(w.http.get(`${path}?companyId=${north}`), others[0]!).expect(200)).body).items).toHaveLength(1);
    const body = JSON.stringify((await w.as(w.http.get(path), await person('ana', { company: 'Norte' })).expect(200)).body);
    for (const secret of [north, south, 'audience', 'compan']) expect(body, secret).not.toContain(secret);
  });

  // ADR-0032: the claim that the product signs and whoever administers the product change the company of a contact, and the bulletins follow it, open or closed.
  it('follows the company of the contact, and who a bulletin is for, at each reading', async () => {
    const [north, south] = [(await post('/v1/companies', { name: 'Norte' })).id, (await post('/v1/companies', { name: 'Sur' })).id];
    const login = await system('iBuilder', { kind: 'PRODUCT', id: w.productA });
    const id = await publish(await draftFor({ kind: 'SOME', companyIds: [north] }, 'Aviso', login));
    const ana = (claims: object = {}) => w.customer({ sub: 'ana', email: 'ana@example.test', ...claims });
    expect(await titles(await ana())).toEqual([]);
    expect(await titles(await ana({ company: 'Norte' }))).toEqual(['Aviso']);
    expect(await titles(await ana({ company: 'Sur' }))).toEqual([]);

    const contact = meSchema.parse((await w.as(w.http.get('/v1/me'), await ana()).expect(200)).body).id;
    const administrator = await world.productAdminOf(w.productA);
    const link = (companyId: string | null) => w.as(w.http.put(`/v1/products/${w.productA}/contacts/${contact}/company`), administrator).send({ companyId }).expect(204);
    const isFor = (expectedVersion: number, companyId: string) =>
      w.as(w.http.put(`/v1/bulletins/${id}`), world.owner).send({ expectedVersion, kind: 'INCIDENT', title: 'Aviso', components: [{ componentId: login, impact: 'DOWN' }], audience: { kind: 'SOME', companyIds: [companyId] } }).expect(200);
    await isFor(2, south);
    expect(await titles(await ana())).toEqual(['Aviso']);
    await link(null);
    expect(await titles(await ana())).toEqual([]);
    await isFor(3, north);
    await post(`/v1/bulletins/${id}/updates`, { expectedVersion: 4, stage: 'RESOLVED', text: 'Ya funciona.' }, 200);
    expect(await titles(await ana())).toEqual([]);
    await link(north);
    expect(await titles(await ana())).toEqual(['Aviso']);
  });

  it('shows the updates newest first and what was corrected as edited, and keeps it once resolved', async () => {
    const id = await incident('No se puede ingresar', await system('iBuilder', { kind: 'PRODUCT', id: w.productA }));
    await post(`/v1/bulletins/${id}/updates`, { expectedVersion: 2, stage: 'RESOLVED', text: 'Ya funciona.' }, 200);
    const [bulletin] = await seenBy(await w.customer());
    expect(bulletin).toMatchObject({ id, stage: 'RESOLVED', updates: [{ stage: 'RESOLVED', text: 'Ya funciona.', edited: false }, { stage: 'INVESTIGATING' }] });
    expect(bulletin?.closedAt).not.toBeNull();
    // A day later it is gone.
    await w.connection.collection('bulletins').updateOne({}, { $set: { closedAt: new Date(w.clock.now().getTime() - 25 * 3_600_000) } });
    expect(await titles(await w.customer())).toEqual([]);
  });

  // ADR-0173 §2: whoever publishes a maintenance chooses since when the customers see it.
  it('shows a maintenance with its hours, from the day that was chosen', async () => {
    const at = (hours: number) => new Date(w.clock.now().getTime() + hours * 3_600_000).toISOString();
    const componentId = await system('iBuilder', { kind: 'PRODUCT', id: w.productA });
    const schedule = { startsAt: at(48), endsAt: at(50) };
    const plan = async (title: string, visibleFrom: string | null) =>
      publish((await post('/v1/bulletins', { kind: 'MAINTENANCE', title, components: [{ componentId }], audience: { kind: 'ALL' }, schedule: { ...schedule, visibleFrom }, text: `${title}: ampliamos el espacio.` })).id);
    await plan('Ya se ve', null);
    await plan('Se ve mañana', at(24));
    const customer = await w.customer();
    expect(await seenBy(customer)).toMatchObject([{ kind: 'MAINTENANCE', title: 'Ya se ve', stage: 'SCHEDULED', startedAt: null, schedule, components: [{ impact: null }] }]);
    expect(JSON.stringify((await w.as(w.http.get(path), customer).expect(200)).body)).not.toContain('visibleFrom');
  });

  // ADR-0173 §4: «registra al contacto una sola vez en un incidente abierto».
  describe('«Me pasa lo mismo»: PUT /v1/me/bulletins/:bulletinId/affected', () => {
    const say = (id: string, who: Headers, status = 204) => w.as(w.http.put(`${path}/${id}/affected`), who).expect(status);
    const person = (sub: string, claims: object = {}) => w.customer({ sub, email: `${sub}@example.test`, ...claims });
    const countOf = async (id: string) => bulletinSchema.parse((await w.as(w.http.get(`/v1/bulletins/${id}`), world.owner).expect(200)).body).affectedCount;

    it('counts a customer once, and says to each one whether they said it', async () => {
      const id = await incident('No se puede ingresar', await system('iBuilder', { kind: 'PRODUCT', id: w.productA }));
      const [ana, beto] = [await person('ana'), await person('beto')];
      expect([(await seenBy(ana))[0]?.affected, await countOf(id)]).toEqual([false, 0]);
      const recorded = () => w.connection.collection('outbox').countDocuments();
      const before = await recorded(); // §10: it is no event, for neither the outbox nor the audit is ever purged
      await say(id, ana);
      await say(id, ana);
      expect(await recorded()).toBe(before);
      expect([(await seenBy(ana))[0]?.affected, (await seenBy(beto))[0]?.affected, await countOf(id)]).toEqual([true, false, 1]);
      await say(id, beto);
      expect(await countOf(id)).toBe(2);
      expect((await w.as(w.http.get(path), ana).expect(200)).text).not.toContain('affectedCount');
    });

    // Golden rule 9: the widget and the company are the token's, by the same reading that shows the bulletins.
    it('is not of what their widget does not show, of a maintenance nor of what was resolved', async () => {
      const north = (await post('/v1/companies', { name: 'Norte' })).id;
      const [login, agile] = [await system('iBuilder', { kind: 'PRODUCT', id: w.productA }), await system('Agilice', { kind: 'PRODUCT', id: w.productB })];
      const [elsewhere, sketch, forNorth] = [await incident('De otro sistema', agile), await draft('Sin publicar', login), await publish(await draftFor({ kind: 'SOME', companyIds: [north] }, 'Solo Norte', login))];
      const ana = await person('ana');
      for (const id of [elsewhere, sketch, forNorth, UNKNOWN, 'not-an-id']) expect(w.problem(await say(id, ana, 404)).code, id).toBe('BULLETIN_NOT_FOUND');
      expect(await countOf(forNorth)).toBe(0);
      await say(forNorth, await person('beto', { company: 'Norte' }));

      const at = (hours: number) => new Date(w.clock.now().getTime() + hours * 3_600_000).toISOString();
      const schedule = { startsAt: at(48), endsAt: at(50), visibleFrom: null };
      const maintenance = await publish((await post('/v1/bulletins', { kind: 'MAINTENANCE', title: 'Mantención', components: [{ componentId: login }], audience: { kind: 'ALL' }, schedule, text: 'Ampliamos el espacio.' })).id);
      expect(w.problem(await say(maintenance, ana, 409)).code).toBe('BULLETIN_NOT_AN_INCIDENT');
      const resolved = await incident('Ya resuelto', login);
      await post(`/v1/bulletins/${resolved}/updates`, { expectedVersion: 2, stage: 'RESOLVED', text: 'Ya funciona.' }, 200);
      expect(w.problem(await say(resolved, ana, 409)).code).toBe('BULLETIN_CLOSED');
      expect([await countOf(maintenance), await countOf(resolved)]).toEqual([null, 0]);
    });

    it('answers the browser of an allowed origin, and nobody but a customer', async () => {
      const id = await incident('No se puede ingresar', await system('iBuilder', { kind: 'PRODUCT', id: w.productA }));
      const [origin, route] = ['https://app.example.com', `${path}/${id}/affected`];
      await w.allowOrigins(w.productA, [origin]);
      await w.http.options(route).set('Origin', origin).set('Access-Control-Request-Method', 'PUT').set('Access-Control-Request-Headers', 'authorization,product-key').expect(204).expect('Access-Control-Allow-Origin', origin);
      await say(id, await person('ana')).set('Origin', origin).expect('Access-Control-Allow-Origin', origin);
      await w.http.put(route).expect(401);
      await say(id, world.owner, 401);
      expect(await countOf(id)).toBe(1);
    });
  });

  // ADR-0044: the widget reads it from the pages of the product.
  it('answers the browser of an allowed origin', async () => {
    const origin = 'https://app.example.com';
    await w.allowOrigins(w.productA, [origin]);
    await w.http.options(path).set('Origin', origin).set('Access-Control-Request-Method', 'GET').set('Access-Control-Request-Headers', 'authorization,product-key').expect(204).expect('Access-Control-Allow-Origin', origin);
    await w.as(w.http.get(path), await w.customer()).set('Origin', origin).expect(200).expect('Access-Control-Allow-Origin', origin);
  });

  it('is for the customers only', async () => {
    await w.http.get(path).expect(401);
    await w.as(w.http.get(path), world.owner).expect(401);
    await w.as(w.http.get('/v1/bulletins'), await w.customer()).expect(401);
  });
});
