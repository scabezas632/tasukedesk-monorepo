import { ticketMoveTargetListSchema, topicCreatedSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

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

  it('refuses a customer token or no credentials at the door', async () => {
    await targets(await w.customer()).expect(401);
    await w.http.get('/v1/ticket-move-targets').expect(401);
  });
});
