import { productAliasListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { ArchiveTopic } from '../src/products/application/archive-topic.js';
import { expectOk } from './support/result.js';
import { adminOf, ticketingWorld } from './support/ticketing-world.js';

/**
 * ADR-0116 §14, §15 (`GET /v1/products/:productId/aliases`): the agents of a product read the aliases of every group that point at it, with their group, for the
 * rule editor's `ALIAS` condition and the report filters; unavailable ones are kept and flagged. Everybody with a role in the product, nobody else.
 */
describe('the aliases of a product (ADR-0116 §14, §15)', () => {
  const w = ticketingWorld();

  it('lists the aliases of every group that point at the product, with their group, flagging the unavailable ones', async () => {
    const portal = await w.group();
    const partners = await w.group();
    const anomaly = await w.groupAlias(portal, w.productA, 'Anomalía en el sistema', 'Algo no funciona');
    await w.groupAlias(portal, w.productB, 'Facturación'); // another product's: never listed under A
    const training = await w.groupAlias(partners, w.productA, 'Capacitación');
    expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId: training.topicId }));

    const res = await w.as(w.http.get(`/v1/products/${w.productA}/aliases`), w.agent(w.ada)).expect(200);

    expect(productAliasListSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({
      items: [
        { id: anomaly.aliasId, label: 'Algo no funciona', groupId: portal, groupName: 'Portal 1', available: true },
        { id: training.aliasId, label: 'Capacitación', groupId: partners, groupName: 'Portal 2', available: false },
      ],
    });
    expect(JSON.stringify(res.body)).not.toContain(anomaly.topicId); // never the topic of an alias
  });

  it('answers an empty list for a product no group points at', async () => {
    await w.as(w.http.get(`/v1/products/${w.productB}/aliases`), w.agent(w.bob)).expect(200, { items: [] });
  });

  it('refuses an agent without a role in the product and a missing token (403, 401)', async () => {
    const group = await w.group();
    await w.groupAlias(group, w.productA, 'Anomalía en el sistema');
    const outsider = await w.as(w.http.get(`/v1/products/${w.productA}/aliases`), w.agent(w.bob)).expect(403);
    expect(w.problem(outsider).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await w.http.get(`/v1/products/${w.productA}/aliases`).expect(401);
  });
});
