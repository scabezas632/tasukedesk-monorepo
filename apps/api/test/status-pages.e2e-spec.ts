import { statusPagesSchema } from '@tasuke/contracts';
import type { BulletinAudience } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreatePersonalAccessToken } from '../src/identity/application/create-personal-access-token.js';
import { ConfigurePersonalAccessTokensSetting } from '../src/installation/application/personal-access-tokens-setting.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The public status pages through the real app (ADR-0173 §8): the administrator of the organization turns them on, and then anybody who has a link reads one. What another organization
 * sees and changes is `cross-tenant-routes`.
 */
describe('the public status pages through the app: /v1/status-pages and /v1/public/status', () => {
  const [CUSTOMERS, DESK] = ['https://estado.example.com', 'https://desk.example.com'];
  const world = configurationWorld({ customerPublicUrl: CUSTOMERS, apiPublicUrl: DESK });
  const { w } = world;
  const logs = captureLogs();
  const pages = '/v1/status-pages';
  const BASE = `${CUSTOMERS}/v1/public/status/`;
  let [builder, login, buying] = ['', '', ''];

  const post = async (route: string, body: object, status = 201) => (await w.as(w.http.post(route), world.owner).send(body).expect(status)).body as { id: string };
  const change = (route: string, body: object, who: Headers = world.owner) => w.as(route === 'settings' ? w.http.patch(`${pages}/settings`) : w.http.put(`${pages}/${route}`), who).send(body);
  const read = async (who: Headers = world.owner) => statusPagesSchema.strict().parse((await w.as(w.http.get(pages), who).expect(200)).body);
  /** What anybody gets of a link, without saying who they are. */
  const visit = (link: string) => w.http.get(new URL(link).pathname).set('Host', new URL(link).host);
  const shown = async (link: string): Promise<string> => (await visit(link).expect(200)).text;
  const incident = async (title: string, componentId: string, audience: BulletinAudience = { kind: 'ALL' }): Promise<string> => {
    const { id } = await post('/v1/bulletins', { kind: 'INCIDENT', title, components: [{ componentId, impact: 'DOWN' }], audience, startedAt: null, stage: 'INVESTIGATING', text: `${title}: lo revisamos.` });
    await post(`/v1/bulletins/${id}/publish`, { expectedVersion: 1 }, 200);
    return id;
  };

  beforeEach(async () => {
    await Promise.all(['service_catalogs', 'bulletins', 'status_pages'].map((name) => w.connection.collection(name).deleteMany({})));
    const group = async (name: string) => (await post('/v1/component-groups', { name, visibility: { kind: 'ALL' } })).id;
    const other = await group('IConstruye');
    builder = await group('iBuilder');
    [login, buying] = [(await post('/v1/service-components', { name: 'Ingreso', groupId: builder })).id, (await post('/v1/service-components', { name: 'Compras', groupId: other })).id];
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the page of a system to anybody who has its link, from when it is turned on until it is turned off, and nothing of another one', async () => {
    const company = (await post('/v1/companies', { name: 'Constructora Norte' })).id;
    await incident('No se puede ingresar', login);
    await incident('Fallan las compras', buying);
    await incident('Falla del norte', login, { kind: 'SOME', companyIds: [company] });
    const [link, never] = [`${BASE}ibuilder`, `${BASE}nunca`];
    const unavailable = (await visit(never).expect(404)).text;
    expect((await visit(link).expect(404)).text).toBe(unavailable);

    await change(`${builder}/switch`, { on: true, timeZone: 'America/Santiago' }).expect(204);
    expect((await read()).groups.map(({ name, on, url, openCount }) => [name, on, url, openCount])).toEqual([['IConstruye', false, `${BASE}iconstruye`, 1], ['iBuilder', true, link, 1]]);
    const html = await shown(link);
    for (const word of ['Estado de iBuilder', 'No se puede ingresar', 'Ingreso', 'hora de Chile']) expect(html, word).toContain(word);
    for (const secret of ['IConstruye', 'ompras', 'norte', 'Norte', builder, login]) expect(html, secret).not.toContain(secret);
    expect((await visit(`${BASE}iconstruye`).expect(404)).text).toBe(unavailable);

    await change('general/switch', { on: true }).expect(204);
    const general = await shown(`${BASE}general`);
    expect(general).toContain('iBuilder');
    for (const secret of ['IConstruye', 'ompras', 'norte']) expect(general, secret).not.toContain(secret);

    await change(`${builder}/switch`, { on: false }).expect(204);
    for (const gone of [link, `${BASE}general`]) expect((await visit(gone).expect(404)).text, gone).toBe(unavailable);
  });

  it('tells the last 90 days of every page with bars once that is chosen, and says while a monitoring is connected, which is when they are recommended', async () => {
    const link = `${BASE}ibuilder`;
    await incident('No se puede ingresar', login);
    await change(`${builder}/switch`, { on: true }).expect(204);
    expect(await read()).toMatchObject({ history: 'LIST', monitored: false });
    expect(await shown(link)).not.toContain('class="days"');

    await change('settings', { history: 'BARS' }).expect(204);
    const { id } = await post('/v1/monitoring/connections', { tool: 'GRAFANA', name: 'Producción' });
    expect(await read()).toMatchObject({ history: 'BARS', monitored: true });
    expect(await shown(link)).toMatch(/<svg class="days"[^>]* aria-label="Ingreso, un cuadro por día de los últimos 90\. [^"]*: Caído\."/);

    await w.as(w.http.post(`/v1/monitoring/connections/${id}/revocation`), world.owner).expect(204);
    expect(await read()).toMatchObject({ history: 'BARS', monitored: false });
    await change('settings', { history: 'CHART' }).expect(422);
  });

  it('answers at the address for the customers, where the one that a page had leads to the one it has', async () => {
    await change(`${builder}/switch`, { on: true }).expect(204);
    await change(`${builder}/address`, { slug: 'obras' }).expect(204);
    expect((await read()).groups[1]).toMatchObject({ slug: 'obras', url: `${BASE}obras` });
    expect((await visit(`${BASE}ibuilder`).expect(302)).headers).toMatchObject({ location: `${BASE}obras`, 'cache-control': 'no-store' });
    expect((await visit(`${DESK}/v1/public/status/obras`).expect(301)).headers['location']).toBe(`${BASE}obras`);
    expect((await visit(`${BASE}OBRAS`).expect(302)).headers['location']).toBe(`${BASE}obras`);
    expect(await shown(`${BASE}obras`)).toContain('Estado de iBuilder');
    await visit(`${CUSTOMERS}${pages}`).expect(404); // nothing of the panel answers there
  });

  it('answers each refusal with its code', async () => {
    const refusal = async (route: string, body: object, status: number) => w.problem(await change(route, body).expect(status));
    for (const nobody of [UNKNOWN, 'not-an-id']) {
      expect(await refusal(`${nobody}/switch`, { on: true }, 404)).toMatchObject({ code: 'COMPONENT_GROUP_NOT_FOUND' });
      expect(await refusal(`${nobody}/address`, { slug: 'x' }, 404)).toMatchObject({ code: 'COMPONENT_GROUP_NOT_FOUND' });
      expect(w.problem(await w.as(w.http.get(`${pages}/${nobody}/preview`), world.owner).expect(404))).toMatchObject({ code: 'COMPONENT_GROUP_NOT_FOUND' });
    }
    await change('general/switch', { on: true }).expect(204);
    expect(await refusal(`${builder}/address`, { slug: 'general' }, 409)).toMatchObject({ code: 'STATUS_PAGE_ADDRESS_TAKEN', field: 'slug' });
    expect(await refusal(`${builder}/address`, { slug: 'Mal escrita' }, 422)).toMatchObject({ code: 'INVALID_STATUS_PAGE_DATA', field: 'slug' });
    expect(await refusal('settings', { timeZone: 'Mars/Olympus' }, 422)).toMatchObject({ code: 'INVALID_STATUS_PAGE_DATA', field: 'timeZone' });
    await change('settings', { nobody: 'declared it' }).expect(422);
  });

  it('lets any role in Desk read them and see how one looks, and only the administrator of the organization change them', async () => {
    const viewer = (await world.agentWith(w.productA, 'VIEWER')).headers;
    expectOk(await w.app.get(ConfigurePersonalAccessTokensSetting).execute({ actor: admin, enabled: true }));
    const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.root, tenantAdmin: true, memberships: [], teamIds: [] };
    const personal = { Authorization: `Bearer ${expectOk(await w.app.get(CreatePersonalAccessToken).execute({ actor, name: 'script' })).token}` };
    for (const who of [viewer, await world.productAdminOf(w.productA), personal]) {
      for (const [route, body] of [[`${builder}/switch`, { on: true }], ['general/address', { slug: 'x' }], ['settings', { showsUngrouped: true }]] as const) expect(w.problem(await change(route, body, who).expect(403)).code).toBe('SERVICE_CATALOG_NOT_ALLOWED');
    }
    expect((await read(viewer)).groups).toHaveLength(2);
    await w.as(w.http.get(`${pages}/${builder}/preview`), viewer).expect(200);
    const nobody = await world.agentWithoutRole();
    for (const route of [pages, `${pages}/general/preview`]) {
      await w.as(w.http.get(route), nobody).expect(403);
      await w.http.get(route).expect(401);
    }
  });

  it('shows whoever may read them how a page looks before it is on, as a page that runs nothing', async () => {
    await incident('No se puede ingresar', login);
    const look = (page: string, language = 'es') => w.as(w.http.get(`${pages}/${page}/preview`), world.owner).set('Accept-Language', language).expect(200);
    const answer = await look(builder);
    expect(answer.text).toContain('No se puede ingresar');
    expect(answer.headers).toMatchObject({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
    expect(answer.headers['content-security-policy']).toMatch(/^default-src 'none'/);
    expect((await look(builder, 'en')).text).toContain('iBuilder status');
    expect((await look('general')).text).toContain('Esta página no está disponible'); // no system is on yet
    await visit(`${BASE}ibuilder`).expect(404);
  });

  it('records who changed what by ids alone, never a name nor an address', async () => {
    await change(`${builder}/switch`, { on: true, timeZone: 'America/Santiago' }).expect(204);
    await change(`${builder}/address`, { slug: 'canario' }).expect(204);
    await change('settings', { showsUngrouped: true }).expect(204);
    await change(`${builder}/switch`, { on: false }).expect(204);
    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ aggregateType: 'StatusPages' }).sort({ occurredAt: 1, _id: 1 }).toArray();
    expect(audited.map(({ eventType }) => String(eventType).replace('bulletins.status-page', ''))).toEqual(['s-configured', '-turned-on', '-address-changed', 's-configured', '-turned-off']);
    expect(JSON.stringify(audited)).toContain(builder);
    for (const secret of ['canario', 'iBuilder', 'ibuilder', 'Santiago']) expect(JSON.stringify(audited), secret).not.toContain(secret);
  });

  it('keeps nothing of whoever opens one, nor says it in the log', async () => {
    await change(`${builder}/switch`, { on: true }).expect(204);
    await w.dispatcher.drain();
    const everything = async (): Promise<string> => {
      const names = (await w.connection.db!.listCollections().toArray()).map(({ name }) => name).filter((name) => !name.startsWith('system.')).sort();
      return JSON.stringify(await Promise.all(names.map(async (name) => [name, await w.connection.collection(name).find({}).toArray()])));
    };
    const before = await everything();
    logs.start();
    logs.expectLive();
    for (const slug of ['ibuilder', 'nunca']) {
      const answer = await visit(`${BASE}${slug}`).set('User-Agent', 'canary-browser').set('Cookie', 'who=canary-person').set('X-Forwarded-For', '203.0.113.77');
      expect(answer.headers['set-cookie']).toBeUndefined();
      expect(answer.text).not.toContain('canary');
    }
    expect(await everything()).toBe(before);
    for (const line of logs.lines) for (const secret of ['canary', '203.0.113.77', 'nunca']) expect(line).not.toContain(secret);
  });
});
