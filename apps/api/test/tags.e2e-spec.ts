import { tagCreatedSchema, tagListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_TAG_NAME = 'Secret tag name';

/** The tag catalog of a product through the real app (ADR-0091 §1, §8): the PRODUCT_ADMIN writes, every member reads, nobody else does either. */
describe('tags through the app: /v1/products/:productId/tags and /v1/tags/:tagId', () => {
  const world = configurationWorld();
  const { w } = world;

  const add = (who: Headers, productId: string, body: unknown) => w.as(w.http.post(`/v1/products/${productId}/tags`), who).send(body as object);
  const list = (who: Headers, productId: string) => w.as(w.http.get(`/v1/products/${productId}/tags`), who);
  const rename = (who: Headers, tagId: string, body: unknown) => w.as(w.http.put(`/v1/tags/${tagId}/name`), who).send(body as object);
  const recolor = (who: Headers, tagId: string, body: unknown) => w.as(w.http.put(`/v1/tags/${tagId}/color`), who).send(body as object);
  const archive = (who: Headers, tagId: string) => w.as(w.http.post(`/v1/tags/${tagId}/archive`), who);
  const restore = (who: Headers, tagId: string) => w.as(w.http.post(`/v1/tags/${tagId}/restore`), who);
  const create = async (admin: Headers, name: string, color?: string): Promise<string> =>
    ((await add(admin, w.productA, color === undefined ? { name } : { name, color }).expect(201)).body as { id: string }).id;

  it('lets the PRODUCT_ADMIN add, rename, recolor, archive and restore a tag, and every member read the catalog', async () => {
    const admin = await world.productAdminOf(w.productA);
    const res = await add(admin, w.productA, { name: ' Riesgo de churn ', color: 'red' }).expect(201);
    expect(tagCreatedSchema.parse(res.body)).toEqual(res.body);
    const id = (res.body as { id: string }).id;
    await rename(admin, id, { name: 'Churn' }).expect(204);
    await recolor(admin, id, { color: null }).expect(204);
    await archive(admin, id).expect(204);
    await restore(admin, id).expect(204);
    const agent = (await world.agentWith(w.productA, 'AGENT')).headers;
    const read = await list(agent, w.productA).expect(200);
    expect(tagListSchema.parse(read.body)).toEqual({ items: [{ id, productId: w.productA, name: 'Churn', color: null, archived: false }] });
  });

  it('refuses a name another tag has, archived included and in any letter case, with 409 TAG_NAME_TAKEN', async () => {
    const admin = await world.productAdminOf(w.productA);
    const id = await create(admin, 'Churn');
    await archive(admin, id).expect(204);
    const res = await add(admin, w.productA, { name: 'CHURN' }).expect(409);
    expect(res.body).toMatchObject({ code: 'TAG_NAME_TAKEN' });
  });

  it('refuses a color outside the palette and a blank name with 422', async () => {
    const admin = await world.productAdminOf(w.productA);
    await add(admin, w.productA, { name: 'Churn', color: '#ff0000' }).expect(422);
    await add(admin, w.productA, { name: '   ' }).expect(422);
  });

  it('refuses every write to an agent, a supervisor and an admin of another product, and the read to a non-member', async () => {
    const admin = await world.productAdminOf(w.productA);
    const id = await create(admin, 'Churn');
    for (const who of [(await world.agentWith(w.productA, 'AGENT')).headers, (await world.agentWith(w.productA, 'SUPERVISOR')).headers, await world.productAdminOf(w.productB)]) {
      await add(who, w.productA, { name: 'Otra' }).expect(403);
      await rename(who, id, { name: 'Otra' }).expect(403);
      await recolor(who, id, { color: 'red' }).expect(403);
      await archive(who, id).expect(403);
      await restore(who, id).expect(403);
    }
    await list(await world.productAdminOf(w.productB), w.productA).expect(403);
  });

  it('answers 404 for a tag that does not exist or is not an id', async () => {
    const admin = await world.productAdminOf(w.productA);
    await rename(admin, UNKNOWN, { name: 'X' }).expect(404);
    await archive(admin, 'churn').expect(404);
  });

  it('audits the catalog changes by ids, never the tag name', async () => {
    const admin = await world.productAdminOf(w.productA);
    const id = await create(admin, SECRET_TAG_NAME, 'teal');
    await w.dispatcher.drain();
    const entries = await w.audit.listByAggregate('TagCatalog', w.productA);
    expect(entries.map((e) => [e.eventType, e.facts])).toEqual([['products.tag-added', { productId: w.productA, tagId: id }]]);
    expect(JSON.stringify([entries, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_TAG_NAME);
  });
});
