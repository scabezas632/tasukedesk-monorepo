import { customerTopicListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { AddTopic } from '../src/products/application/add-topic.js';
import { ArchiveTopic } from '../src/products/application/archive-topic.js';
import { expectOk } from './support/result.js';
import { adminOf, ticketingWorld } from './support/ticketing-world.js';

/**
 * The customer topics (ADR-0042, slice 8d): `GET /v1/me/topics` answers the ACTIVE topics of the product of the customer's token as a tree, so the widget offers them as a
 * cascade; nothing of another product, nothing archived, and no field an administrator reads. Agents and services read the configuration instead.
 */
describe('the customer topics (GET /v1/me/topics)', () => {
  const w = ticketingWorld();
  const topic = async (productId: string, name: string, parentTopicId: string | null = null): Promise<string> =>
    expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(productId), productId, name, parentTopicId })).topicId;

  it('answers the active topics of the product of the token, parents first and by name, with id, name, parent and depth only', async () => {
    const app = await topic(w.productA, 'Aplicación móvil');
    const login = await topic(w.productA, 'Inicio de sesión', app);
    const billing = await topic(w.productA, 'Facturación');
    const gone = await topic(w.productA, 'Archivado');
    expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId: gone }));
    await topic(w.productB, 'De otro producto');
    const res = await w.as(w.http.get('/v1/me/topics'), await w.customer()).expect(200);
    expect(customerTopicListSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({
      items: [
        { id: app, name: 'Aplicación móvil', parentTopicId: null, depth: 1 },
        { id: billing, name: 'Facturación', parentTopicId: null, depth: 1 },
        { id: login, name: 'Inicio de sesión', parentTopicId: app, depth: 2 },
      ],
    });
  });

  it('answers an empty tree when the product has no topics', async () => {
    expect((await w.as(w.http.get('/v1/me/topics'), await w.customer({}, w.productB, 'B')).expect(200)).body).toEqual({ items: [] });
  });

  it('is the customers\' only: an agent, a service or nobody gets 401', async () => {
    await w.as(w.http.get('/v1/me/topics'), w.agent(w.ada)).expect(401);
    await w.as(w.http.get('/v1/me/topics'), w.service(w.serviceKeyA)).expect(401);
    await w.http.get('/v1/me/topics').expect(401);
  });

  it('answers CORS like the other customer routes (ADR-0044)', async () => {
    await w.allowOrigins(w.productA, ['https://app.obrapro.example.com']);
    const preflight = await w.http.options('/v1/me/topics').set('Origin', 'https://app.obrapro.example.com').set('Access-Control-Request-Method', 'GET').expect(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('https://app.obrapro.example.com');
    const res = await w.as(w.http.get('/v1/me/topics'), await w.customer()).set('Origin', 'https://app.obrapro.example.com').expect(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://app.obrapro.example.com');
  });

  // ADR-0116 §9: a group's widget reads its topics under its aliases (`GET /v1/me/aliases`); this route answers it a 422 that says so.
  it('answers a customer of a product group 422 TOPICS_REQUIRE_PRODUCT_KEY', async () => {
    const group = await w.group();
    const res = await w.as(w.http.get('/v1/me/topics'), await w.groupCustomer(group)).expect(422);
    expect(w.problem(res)).toMatchObject({ status: 422, code: 'TOPICS_REQUIRE_PRODUCT_KEY' });
    expect(w.problem(res).detail).toContain('/v1/me/aliases');
  });
});
