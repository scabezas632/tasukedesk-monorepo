import { academyPortalSchema, problemDetailsSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const [CUSTOMERS, ACADEMY] = ['clientes.example.com', 'academia.example.com'];
const COMPLETE = { domain: ACADEMY, accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar' };

/** The portals of the academy through the real app (ADR-0176). */
describe('the portals of the academy through the app', () => {
  const world = configurationWorld({ customerPublicUrl: `https://${CUSTOMERS}`, academyPublicUrls: [`https://${ACADEMY}`] });
  const { w } = world;
  beforeEach(async () => {
    await w.connection.collection('academy_portals').deleteMany({});
  });
  const ofProduct = (productId = w.productA): string => `/v1/knowledge/products/${productId}/portal`;
  const ofGroup = (groupId: string): string => `/v1/knowledge/product-groups/${groupId}/portal`;
  const read = async (path: string, headers: Headers) => academyPortalSchema.parse((await w.http.get(path).set(headers).expect(200)).body);
  const change = (path: string, headers: Headers, body: object) => w.http.patch(path).set(headers).send(body);
  const refused = async (path: string, headers: Headers, body: object, status: number) => problemDetailsSchema.loose().parse((await change(path, headers, body).expect(status)).body);
  const identify = async (path: string, issuer: string, headers: Headers) => {
    await w.http.put(`${path}/customer-identity`).set(headers).send({ issuer, jwksUri: 'https://keys.example.com/jwks.json' }).expect(204);
  };
  const group = async (): Promise<string> => ((await w.http.post('/v1/product-groups').set(world.owner).send({ name: 'iBuilder' }).expect(201)).body as { id: string }).id;

  it('answer at their domains the paths of a portal and of its academy, and no other of the installation', async () => {
    const status = async (host: string, path: string) => (await w.http.get(path).set('Host', host)).status;

    expect(await status('desk.example.com', '/v1/tickets')).toBe(401); // where the panel is, the API is whole
    expect(await status(ACADEMY, '/v1/tickets')).toBe(404);
    expect(await status(ACADEMY, ofProduct())).toBe(404); // nor is a portal set up from there
    expect(await status(ACADEMY, '/')).toBe(404);
    expect(await status(ACADEMY, '/v1/me/academy')).toBe(401); // the academy asks who it is
    expect(await status(CUSTOMERS, '/v1/tickets')).toBe(404);
  });

  it('are set up by who administers the product, and turned on once nothing is missing', async () => {
    const boss = await world.productAdminOf(w.productA);
    expect(await read(ofProduct(), boss)).toMatchObject({
      on: false, name: null, domain: null, url: null, language: 'es', links: [],
      domains: [{ name: CUSTOMERS, url: `https://${CUSTOMERS}`, taken: false }, { name: ACADEMY, url: `https://${ACADEMY}`, taken: false }],
    });

    expect(await refused(ofProduct(), boss, { on: true, accountName: 'iBuilder' }, 422)).toMatchObject({ code: 'ACADEMY_PORTAL_NOT_READY', missing: expect.arrayContaining(['domain', 'signInUrl']) });
    expect(await read(ofProduct(), boss)).toMatchObject({ on: false, accountName: null }); // nothing of a refused change stays

    await identify(`/v1/products/${w.productA}`, 'https://portal.example.com', boss);
    const welcome = { title: { es: 'Bienvenido', en: '' }, text: { es: 'Aprende a usar iBuilder', en: '' } };
    const links = [{ label: { es: 'Ayuda', en: 'Help' }, url: 'https://www.example.com/ayuda' }];
    await change(ofProduct(), boss, { ...COMPLETE, on: true, language: 'browser', welcome, links, headerColor: '#1E3A8A' }).expect(204);
    expect(await read(ofProduct(), boss)).toMatchObject({ ...COMPLETE, on: true, url: `https://${ACADEMY}`, identified: true, language: 'browser', welcome, links, headerColor: '#1e3a8a', inheritedHeaderColor: expect.stringMatching(/^#[0-9a-f]{6}$/) as unknown });

    const preview = (body: object, headers = boss) => w.http.post(`${ofProduct()}/preview`).set(headers).send(body);
    const seen = await preview({ locale: 'en', accountName: 'Otra cuenta', links: [] }).expect(200).expect('Content-Type', 'text/html; charset=utf-8').expect('Cache-Control', 'no-store');
    expect(seen.text).toMatch(/<h1>Bienvenido<\/h1>[\s\S]*Sign in with Otra cuenta/);
    await preview({ locale: 'es', links: [{ label: { es: 'x', en: '' }, url: 'javascript:alert(1)' }] }).expect(422);
    await preview({ locale: 'es', name: 'Academia' }).expect(422);
    for (const other of await world.notAdminsOfA()) await preview({ locale: 'es' }, other).expect(403);
    expect(await read(ofProduct(), boss)).toMatchObject({ ...COMPLETE, links }); // it kept nothing

    const home = () => w.http.get('/').set('Host', ACADEMY);
    const shown = await home().expect(200).expect('Content-Type', 'text/html; charset=utf-8');
    expect(shown.text).toMatch(/<h1>Bienvenido<\/h1>[\s\S]*Aprende a usar iBuilder[\s\S]*Entrar con iBuilder/); // the browser says no language: it is in Spanish
    expect(shown.text).toContain('--header: #1e3a8a;');
    expect(shown.text).toContain('Respuestas para seguir trabajando');
    expect(shown.text).not.toMatch(/Cursos cortos|Un certificado a tu nombre/); // nothing of what this academy does not have (ADR-0186)
    expect((await home().set('Accept-Language', 'en')).text).toMatch(/Sign in with iBuilder[\s\S]*<a href="https:\/\/www\.example\.com\/ayuda">Help<\/a>/);
    await w.http.get('/').set('Host', CUSTOMERS).expect(404).expect('Content-Type', 'text/html; charset=utf-8'); // the portal took the other domain
    await w.http.post(`/v1/products/${w.productA}/deactivate`).set(world.owner).expect(204);
    await home().expect(404);
    await w.http.post(`/v1/products/${w.productA}/reactivate`).set(world.owner).expect(204);
    await home().expect(200);

    await w.dispatcher.drain();
    const [entry] = await w.connection.collection('audit_entries').find({ eventType: 'knowledge.academy-portal-changed' }).toArray();
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toMatch(/Bienvenido|iBuilder|example\.com/);
  });

  it('are one for each domain, and that of a group leaves its own free when the group goes', async () => {
    const [boss, groupId] = [await world.productAdminOf(w.productA), await group()];
    await identify(`/v1/products/${w.productA}`, 'https://portal.example.com', boss);
    await identify(`/v1/product-groups/${groupId}`, 'https://group.example.com', world.owner);

    await change(ofGroup(groupId), world.owner, { ...COMPLETE, on: true, name: 'Academia iBuilder' }).expect(204);
    expect(await read(ofGroup(groupId), world.owner)).toMatchObject({ on: true, name: 'Academia iBuilder', title: 'Academia iBuilder' });
    expect((await read(ofProduct(), boss)).domains.map(({ taken }) => taken)).toEqual([false, true]);
    expect(await refused(ofProduct(), boss, { ...COMPLETE, on: true }, 409)).toMatchObject({ code: 'ACADEMY_PORTAL_DOMAIN_TAKEN' });

    await w.http.delete(`/v1/product-groups/${groupId}`).set(world.owner).expect(204);
    await w.dispatcher.drain();
    expect(await w.connection.collection('academy_portals').countDocuments({})).toBe(0);
    await change(ofProduct(), boss, { ...COMPLETE, on: true }).expect(204);
  });

  it('are of nobody else, and refuse what they do not know', async () => {
    const [boss, groupId] = [await world.productAdminOf(w.productA), await group()];
    for (const other of await world.notAdminsOfA()) {
      await w.http.get(ofProduct()).set(other).expect(403);
      await change(ofProduct(), other, { language: 'en' }).expect(403);
    }
    await w.http.get(ofGroup(groupId)).set(boss).expect(403);
    await change(ofGroup(groupId), boss, { language: 'en' }).expect(403);
    await w.http.get(ofProduct()).expect(401);
    await w.http.get(ofGroup('00000000-0000-7000-8000-0000000000ff')).set(world.owner).expect(404);

    await change(ofProduct(), boss, { name: 'Academia' }).expect(422); // that of a product takes its name from the academy
    await change(ofProduct(), boss, { logo: 'x' }).expect(422);
    expect(await refused(ofProduct(), boss, { signInUrl: 'javascript:alert(1)' }, 422)).toMatchObject({ code: 'INVALID_ACADEMY_PORTAL' });
    expect(await w.connection.collection('academy_portals').countDocuments({})).toBe(0);
  });
});
