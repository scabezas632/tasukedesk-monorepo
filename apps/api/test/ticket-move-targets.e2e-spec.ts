import { ticketMoveTargetListSchema, topicCreatedSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';

/**
 * ADR-0095 section 2 through the real app: the products a ticket may be moved to, which any active agent reads, even one without a role in them (the mover needs none
 * in the destination). A product without its help desk takes no tickets and is not a destination.
 */
describe('the destinations of a move through the app: GET /v1/ticket-move-targets', () => {
  const world = configurationWorld();
  const { w } = world;
  const targets = (who: Headers) => w.as(w.http.get('/v1/ticket-move-targets'), who);
  const addTopic = async (admin: Headers, productId: string, name: string, parentTopicId: string | null = null): Promise<string> =>
    topicCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${productId}/topics`), admin).send({ name, parentTopicId }).expect(201)).body).id;

  it('lists the products that take tickets by name, with their active topics, to any active agent, even one without a role in them', async () => {
    const admin = await world.productAdminOf(w.productB);
    const access = await addTopic(admin, w.productB, 'Accesos');
    const vpn = await addTopic(admin, w.productB, 'VPN', access);
    const gone = await addTopic(admin, w.productB, 'Archivado');
    await w.as(w.http.post(`/v1/topics/${gone}/archive`), admin).expect(204);

    const expected = {
      items: [
        { id: w.productA, name: 'Product AAA', topics: [] },
        {
          id: w.productB,
          name: 'Product BBB',
          topics: [
            { id: access, name: 'Accesos', parentTopicId: null, depth: 1 },
            { id: vpn, name: 'VPN', parentTopicId: access, depth: 2 },
          ],
        },
      ],
    }; // Product CCC has no help desk: it takes no tickets
    for (const who of [w.agent(w.ada), w.agent(w.bob), await world.agentWithoutRole(), world.owner]) expect(ticketMoveTargetListSchema.parse((await targets(who).expect(200)).body)).toEqual(expected);
  });

  it('lists only the current members of a product group for a ticket that entered through it, and refuses a group that is not an id with 422 (ADR-0116 §13)', async () => {
    const GROUP = '00000000-0000-7000-8000-0000000000d1';
    const groups = w.connection.collection('product_groups');
    const [product] = await w.connection.collection('products').find({}).limit(1).toArray();
    const at = new Date('2026-11-17T09:00:00.000Z');
    await groups.insertOne({ _id: toBinary(GROUP) as never, tenantId: product?.['tenantId'], version: 1, name: 'Portal Acme', members: [toBinary(w.productB)], aliases: [], createdAt: at, updatedAt: at });
    try {
      const listed = (query: string) => w.as(w.http.get(`/v1/ticket-move-targets?${query}`), w.agent(w.ada));
      expect(ticketMoveTargetListSchema.parse((await listed(`groupId=${GROUP}`).expect(200)).body).items.map((target) => target.id)).toEqual([w.productB]);
      expect((await listed('groupId=00000000-0000-7000-8000-0000000000d9').expect(200)).body).toEqual({ items: [] });
      const invalid = await listed('groupId=Portal%20Acme').expect(422);
      expect(JSON.stringify(invalid.body)).not.toContain('Portal Acme');
      expect(invalid.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    } finally {
      await groups.deleteMany({});
    }
  });

  it('refuses a customer token or no credentials at the door', async () => {
    await targets(await w.customer()).expect(401);
    await w.http.get('/v1/ticket-move-targets').expect(401);
  });
});
