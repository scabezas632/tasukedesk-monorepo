import { serviceCatalogSchema, componentGroupCreatedSchema, serviceComponentCreatedSchema } from '@tasuke/contracts';
import type { ComponentVisibility, ServiceCatalog } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { configurationWorld } from './support/configuration-world.js';
import { admin, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The components of Shirase through the real app (ADR-0173 §3, §9): the administrator of the organization defines them and where they are seen; any role in Desk reads
 * them. What another organization sees and changes is `cross-tenant-routes`.
 */
describe('components through the app: /v1/service-components and /v1/component-groups', () => {
  const world = configurationWorld();
  const { w } = world;
  const owner = (): Headers => world.owner;
  const groups = '/v1/component-groups';
  const components = '/v1/service-components';

  beforeEach(async () => {
    // The world clears only the collections it knows.
    await Promise.all(['service_catalogs', 'product_groups'].map((name) => w.connection.collection(name).deleteMany({})));
  });

  const ALL: ComponentVisibility = { kind: 'ALL' };
  const onlyProduct = (id: string): ComponentVisibility => ({ kind: 'SOME', widgets: [{ kind: 'PRODUCT', id }] });
  const read = async (who: Headers = owner()): Promise<ServiceCatalog> => serviceCatalogSchema.parse((await w.as(w.http.get(components), who).expect(200)).body);
  const addGroup = async (name: string, visibility: ComponentVisibility = ALL): Promise<string> =>
    componentGroupCreatedSchema.parse((await w.as(w.http.post(groups), owner()).send({ name, visibility }).expect(201)).body).id;
  const addComponent = async (body: object): Promise<string> => serviceComponentCreatedSchema.parse((await w.as(w.http.post(components), owner()).send(body).expect(201)).body).id;

  it('lets the administrator of the organization build, change, order and empty the catalog', async () => {
    const [first, second] = [await addGroup('iBuilder', onlyProduct(w.productA)), await addGroup('Agilice')];
    const login = await addComponent({ name: 'Ingreso', description: 'Entrar', groupId: first });
    const upload = await addComponent({ name: 'Documentos', groupId: first });
    const alone = await addComponent({ name: 'Sitio', visibility: ALL });
    await w.as(w.http.put(`${groups}/order`), owner()).send({ groupIds: [second, first] }).expect(204);
    await w.as(w.http.put(`${components}/order`), owner()).send({ groupId: first, componentIds: [upload, login] }).expect(204);
    await w.as(w.http.put(`${groups}/${second}`), owner()).send({ name: 'Agilice 2', visibility: onlyProduct(w.productB) }).expect(204);
    await w.as(w.http.put(`${components}/${alone}`), owner()).send({ name: 'Sitio web', groupId: second }).expect(204);
    const view = await read();
    expect(view.groups.map((g) => [g.name, g.visibility, g.components.map((c) => c.name)])).toEqual([
      ['Agilice 2', onlyProduct(w.productB), ['Sitio web']],
      ['iBuilder', onlyProduct(w.productA), ['Documentos', 'Ingreso']],
    ]);
    expect(view.widgets.map((widget) => widget.id).sort()).toEqual([w.productA, w.productB, w.productEmpty].sort());

    expect(w.problem(await w.as(w.http.delete(`${groups}/${second}`), owner()).expect(409))).toMatchObject({ code: 'COMPONENT_GROUP_NOT_EMPTY' });
    await w.as(w.http.delete(`${components}/${alone}`), owner()).expect(204);
    await w.as(w.http.delete(`${groups}/${second}`), owner()).expect(204);
    expect((await read()).groups.map((g) => g.id)).toEqual([first]);
  });

  it('answers each refusal with its code', async () => {
    const group = await addGroup('iBuilder');
    await addComponent({ name: 'Ingreso', groupId: group });
    const send = (path: string, body: object, status: number) => w.as(w.http.post(path), owner()).send(body).expect(status);
    expect(w.problem(await send(groups, { name: 'IBUILDER', visibility: ALL }, 409))).toMatchObject({ code: 'COMPONENT_GROUP_NAME_TAKEN' });
    expect(w.problem(await send(components, { name: 'ingreso', groupId: group }, 409))).toMatchObject({ code: 'SERVICE_COMPONENT_NAME_TAKEN' });
    expect(w.problem(await send(groups, { name: 'x' }, 422))).toMatchObject({ code: 'VISIBILITY_REQUIRED' });
    expect(w.problem(await send(groups, { name: 'x', visibility: onlyProduct(UNKNOWN) }, 422))).toMatchObject({ code: 'WIDGET_NOT_AVAILABLE' });
    expect(w.problem(await send(components, { name: 'x', groupId: group, visibility: ALL }, 422))).toMatchObject({ code: 'INVALID_SERVICE_CATALOG_DATA', field: 'visibility' });
    expect(w.problem(await send(components, { name: 'x', groupId: UNKNOWN }, 422))).toMatchObject({ field: 'groupId' });
    expect(w.problem(await w.as(w.http.delete(`${groups}/${UNKNOWN}`), owner()).expect(404))).toMatchObject({ code: 'COMPONENT_GROUP_NOT_FOUND' });
    expect(w.problem(await w.as(w.http.delete(`${components}/not-an-id`), owner()).expect(404))).toMatchObject({ code: 'SERVICE_COMPONENT_NOT_FOUND' });
  });

  it('lets any role in a product read, and nobody but the administrator of the organization write', async () => {
    const group = await addGroup('iBuilder');
    const viewer = (await world.agentWith(w.productA, 'VIEWER')).headers;
    const productAdmin = await world.productAdminOf(w.productA);
    for (const who of [viewer, productAdmin, w.agent(w.ada)]) {
      expect((await read(who)).groups).toHaveLength(1);
      for (const write of [
        () => w.as(w.http.post(groups), who).send({ name: 'x', visibility: ALL }),
        () => w.as(w.http.put(`${groups}/${group}`), who).send({ name: 'x', visibility: ALL }),
        () => w.as(w.http.delete(`${groups}/${group}`), who),
        () => w.as(w.http.put(`${groups}/order`), who).send({ groupIds: [group] }),
        () => w.as(w.http.post(components), who).send({ name: 'x', visibility: ALL }),
      ]) {
        expect(w.problem(await write().expect(403)).code).toBe('SERVICE_CATALOG_NOT_ALLOWED');
      }
    }
    await w.as(w.http.get(components), await world.agentWithoutRole()).expect(403);
    await w.http.get(components).expect(401);
  });

  it('takes a deleted product group and a deleted product out of every visibility, leaving none rather than all', async () => {
    const created = await w.as(w.http.post('/v1/product-groups'), owner()).send({ name: 'Suite' }).expect(201);
    const suite = (created.body as { id: string }).id;
    await w.as(w.http.put(`/v1/product-groups/${suite}/customer-identity`), owner()).send({ issuer: 'https://login.suite.example.com', jwksUri: 'https://keys.suite.example.com/jwks.json' }).expect(204);
    await addGroup('iBuilder', { kind: 'SOME', widgets: [{ kind: 'PRODUCT_GROUP', id: suite }, { kind: 'PRODUCT', id: w.productB }] });
    await w.as(w.http.delete(`/v1/product-groups/${suite}`), owner()).expect(204);
    await w.dispatcher.drain();
    expect((await read()).groups[0]?.visibility).toEqual(onlyProduct(w.productB));
    await w.as(w.http.post(`/v1/products/${w.productB}/deactivate`), owner()).expect(204);
    await w.as(w.http.delete(`/v1/products/${w.productB}`), owner()).expect(204);
    const unseen: ComponentVisibility = { kind: 'SOME', widgets: [] };
    const [group] = (await read()).groups;
    expect(group?.visibility).toEqual(unseen);
    // It may be renamed as it is: nobody is made to choose who sees it.
    await w.as(w.http.put(`${groups}/${group?.id}`), owner()).send({ name: 'iBuilder 2', visibility: unseen }).expect(204);
    expect((await read()).groups[0]).toMatchObject({ name: 'iBuilder 2', visibility: unseen });
  });

  // ADR-0173 §9: Publicador alone opens nothing of the tickets, the contacts or the configuration that an agent without a role does not.
  it('lets a Publicador without a role in Desk read the components, and nothing more than that', async () => {
    await addGroup('iBuilder');
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Publisher' }));
    await w.as(w.http.put(`/v1/agents/${agentId}/bulletin-publisher`), owner()).expect(204);
    const publisher: Headers = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
    const nobody = await world.agentWithoutRole();
    expect((await read(publisher)).groups).toHaveLength(1);
    expect(w.problem(await w.as(w.http.post(groups), publisher).send({ name: 'x', visibility: ALL }).expect(403)).code).toBe('SERVICE_CATALOG_NOT_ALLOWED');
    for (const path of [`/v1/tickets?productId=${w.productA}`, `/v1/products/${w.productA}`, `/v1/contacts?productId=${w.productA}`, '/v1/agents', '/v1/knowledge/products']) {
      const [mine, theirs] = [await w.as(w.http.get(path), publisher), await w.as(w.http.get(path), nobody)];
      expect([path, mine.status, mine.status < 300 ? mine.body : mine.body.code]).toEqual([path, theirs.status, theirs.status < 300 ? theirs.body : theirs.body.code]);
    }
  });

  // The catalog is one document: writers that arrive together, the very first ones included, lose nothing and break no limit.
  it('keeps every group added at once, and never more than the limit', async () => {
    const add = (name: string) => w.as(w.http.post(groups), owner()).send({ name, visibility: ALL });
    const first = await Promise.all(Array.from({ length: 8 }, (_, i) => add(`first ${i}`)));
    expect(first.map((res) => res.status)).toEqual(Array(8).fill(201));
    for (let i = 8; i < 19; i++) await add(`group ${i}`).expect(201);
    const last = await Promise.all(Array.from({ length: 4 }, (_, i) => add(`last ${i}`)));
    expect(last.map((res) => res.status).sort()).toEqual([201, 409, 409, 409]);
    for (const refused of last.filter((res) => res.status === 409)) expect(w.problem(refused).code).toBe('COMPONENT_GROUP_LIMIT_REACHED');
    expect((await read()).groups).toHaveLength(20);
  });
});

