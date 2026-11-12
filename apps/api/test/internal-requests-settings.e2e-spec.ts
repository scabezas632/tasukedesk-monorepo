import { internalRequestSettingsSchema, internalRequestTargetListSchema, topicCreatedSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * ADR-0110 §1, §2 through the real app: whether a product receives internal requests, read by its agents and turned on by its PRODUCT_ADMIN, and the targets an agent
 * may choose from, which any active agent reads, even one without a role in them.
 */
describe('internal requests through the app: /v1/products/:productId/internal-requests and /v1/internal-request-targets', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/internal-requests`), who);
  const configure = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/internal-requests`), who).send(body as object);
  const targets = (who: Headers) => w.as(w.http.get('/v1/internal-request-targets'), who);
  const addTopic = async (admin: Headers, productId: string, name: string, parentTopicId: string | null = null): Promise<string> =>
    topicCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${productId}/topics`), admin).send({ name, parentTopicId }).expect(201)).body).id;

  it('is off for any agent of the product until its PRODUCT_ADMIN turns it on, audited once', async () => {
    expect(internalRequestSettingsSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body)).toEqual({ receivesInternalRequests: false });

    const admin = await world.productAdminOf(w.productA);
    await configure(admin, w.productA, { receivesInternalRequests: true }).expect(204);
    await configure(admin, w.productA, { receivesInternalRequests: true }).expect(204); // the same value writes nothing

    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toEqual({ receivesInternalRequests: true });
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.internal-requests-configured');
    expect(entries.map((e) => e.facts)).toEqual([{ productId: w.productA }]);
  });

  it('is the PRODUCT_ADMIN\'s to change: everybody else gets a 403 and nothing changes', async () => {
    for (const who of await world.notAdminsOfA()) expect(w.problem(await configure(who, w.productA, { receivesInternalRequests: true }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    const stored = await w.connection.collection('products').findOne({ _id: toBinary(w.productA) });
    expect(stored?.['receivesInternalRequests']).toBe(false);
  });

  it.each([
    ['a value that is not a boolean', { receivesInternalRequests: 'yes' }],
    ['no value', {}],
    ['a field the setting does not have', { receivesInternalRequests: true, name: 'TI' }],
  ])('refuses %s (422 VALIDATION_FAILED)', async (_, body) => {
    expect(w.problem(await configure(await world.productAdminOf(w.productA), w.productA, body).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('tells an agent of another product it may not read it, and refuses a customer token or no credentials at the door', async () => {
    expect(w.problem(await read(w.agent(w.bob), w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.put(`/v1/products/${w.productA}/internal-requests`).send({ receivesInternalRequests: true }).expect(401);
  });

  it('lists the products that receive internal requests with their active topics to any active agent, even one without a role in them', async () => {
    const admin = await world.productAdminOf(w.productA);
    const access = await addTopic(admin, w.productA, 'Accesos');
    const vpn = await addTopic(admin, w.productA, 'VPN', access);
    const gone = await addTopic(admin, w.productA, 'Archivado');
    await w.as(w.http.post(`/v1/topics/${gone}/archive`), admin).expect(204);

    for (const who of [w.agent(w.bob), await world.agentWithoutRole(), world.owner]) expect((await targets(who).expect(200)).body).toEqual({ items: [] });

    await configure(admin, w.productA, { receivesInternalRequests: true }).expect(204);
    const expected = {
      items: [
        {
          id: w.productA,
          name: 'Product AAA',
          topics: [
            { id: access, name: 'Accesos', parentTopicId: null, depth: 1 },
            { id: vpn, name: 'VPN', parentTopicId: access, depth: 2 },
          ],
        },
      ],
    };
    for (const who of [w.agent(w.bob), await world.agentWithoutRole(), world.owner, w.agent(w.ada)]) expect(internalRequestTargetListSchema.parse((await targets(who).expect(200)).body)).toEqual(expected);
  });

  it('refuses a customer token or no credentials at the door of the targets', async () => {
    await targets(await w.customer()).expect(401);
    await w.http.get('/v1/internal-request-targets').expect(401);
  });
});
