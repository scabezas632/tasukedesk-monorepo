import { workflowCanvasSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The workflow canvas layout through the real app (ADR-0093): any member of the product reads it (ADR-0038), only its PRODUCT_ADMIN moves a node (ADR-0017). The guard only
 * authenticates; the use case authorizes (golden rule 9).
 */
describe('workflow canvas through the app: /v1/products/:productId/workflow-canvas', () => {
  const world = configurationWorld();
  const { w } = world;

  const read = (who: Headers, productId: string) => w.as(w.http.get(`/v1/products/${productId}/workflow-canvas`), who);
  const move = (who: Headers, productId: string, statusId: string, body: unknown) => w.as(w.http.put(`/v1/products/${productId}/workflow-canvas/nodes/${statusId}`), who).send(body as object);
  const style = (who: Headers, productId: string, from: string, to: string, body: unknown) =>
    w.as(w.http.put(`/v1/products/${productId}/workflow-canvas/edges/${from}/${to}`), who).send(body as object);
  const statusesOf = async (productId: string) => (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot().statuses.map((s) => s.id);

  it('lets the PRODUCT_ADMIN move nodes one at a time (204) and every member read them back', async () => {
    const [first, second] = (await statusesOf(w.productA)) as [string, string];
    const admin = await world.productAdminOf(w.productA);
    expect((await read(admin, w.productA).expect(200)).body).toEqual({ productId: w.productA, nodes: [], edges: [] });
    await move(admin, w.productA, first, { x: 40, y: 80 }).expect(204);
    await move(admin, w.productA, second, { x: 320, y: 80 }).expect(204);
    await move(admin, w.productA, first, { x: 60, y: -20.5 }).expect(204);
    for (const who of [w.agent(w.ada), w.agent(w.sam), admin]) {
      const res = await read(who, w.productA).expect(200);
      expect(workflowCanvasSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ productId: w.productA, nodes: [{ statusId: first, x: 60, y: -20.5 }, { statusId: second, x: 320, y: 80 }], edges: [] });
    }
  });

  it('refuses a member of the product who is not its PRODUCT_ADMIN (403), writing nothing', async () => {
    const [first] = (await statusesOf(w.productA)) as [string];
    for (const who of [w.agent(w.ada), w.agent(w.sam)]) {
      expect(w.problem(await move(who, w.productA, first, { x: 1, y: 1 }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    expect(((await read(w.agent(w.ada), w.productA).expect(200)).body as { nodes: unknown[] }).nodes).toEqual([]);
  });

  it('refuses everybody who holds no role in the product, to read or to move, before it is known whether the product exists', async () => {
    const [first] = (await statusesOf(w.productA)) as [string];
    for (const who of await world.notMembersOfA()) {
      expect(w.problem(await read(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      await read(who, UNKNOWN).expect(403);
      await move(who, w.productA, first, { x: 1, y: 1 }).expect(403);
    }
  });

  it('answers 404 STATUS_NOT_FOUND for a status of another product, and 422 for a position out of range or a malformed body', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [ofB] = (await statusesOf(w.productB)) as [string];
    const [first] = (await statusesOf(w.productA)) as [string];
    expect(w.problem(await move(admin, w.productA, ofB, { x: 1, y: 1 }).expect(404)).code).toBe('STATUS_NOT_FOUND');
    expect(w.problem(await move(admin, w.productA, 'not-an-id', { x: 1, y: 1 }).expect(404)).code).toBe('STATUS_NOT_FOUND');
    expect(w.problem(await move(admin, w.productA, first, { x: 100_001, y: 0 }).expect(422))).toMatchObject({ code: 'INVALID_WORKFLOW_DATA', field: 'position' });
    expect(w.problem(await move(admin, w.productA, first, { x: 1 }).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401), to read or to move', async () => {
    await read(await w.customer(), w.productA).expect(401);
    await read(w.service(w.serviceKeyA), w.productA).expect(401);
    await w.http.get(`/v1/products/${w.productA}/workflow-canvas`).expect(401);
    const [first] = (await statusesOf(w.productA)) as [string];
    await move(await w.customer(), w.productA, first, { x: 1, y: 1 }).expect(401);
    await move(w.service(w.serviceKeyA), w.productA, first, { x: 1, y: 1 }).expect(401);
    await w.http.put(`/v1/products/${w.productA}/workflow-canvas/nodes/${first}`).send({ x: 1, y: 1 }).expect(401);
    expect(((await read(await world.productAdminOf(w.productA), w.productA).expect(200)).body as { nodes: unknown[] }).nodes).toEqual([]);
  });

  describe('arrow styles (ADR-0094)', () => {
    it('lets the PRODUCT_ADMIN style arrows one at a time (204), the last write of an arrow winning, and every member read them back', async () => {
      const [first, second] = (await statusesOf(w.productA)) as [string, string];
      const admin = await world.productAdminOf(w.productA);
      await style(admin, w.productA, first, second, { shape: 'straight', fromAnchor: 'right-end', toAnchor: 'left-start' }).expect(204);
      await style(admin, w.productA, second, first, { shape: 'curved', fromAnchor: 'bottom-center' }).expect(204);
      await style(admin, w.productA, first, second, { shape: 'straight', fromAnchor: null, toAnchor: 'top-center' }).expect(204);
      await move(admin, w.productA, first, { x: 5, y: 5 }).expect(204);
      for (const who of [w.agent(w.ada), admin]) {
        const res = await read(who, w.productA).expect(200);
        expect(workflowCanvasSchema.parse(res.body)).toEqual(res.body);
        expect(res.body).toEqual({
          productId: w.productA,
          nodes: [{ statusId: first, x: 5, y: 5 }],
          edges: [
            { fromStatusId: first, toStatusId: second, shape: 'straight', fromAnchor: null, toAnchor: 'top-center' },
            { fromStatusId: second, toStatusId: first, shape: 'curved', fromAnchor: 'bottom-center', toAnchor: null },
          ],
        });
      }
    });

    it('refuses a member who is not the PRODUCT_ADMIN (403) and anybody outside the product, writing nothing', async () => {
      const [first, second] = (await statusesOf(w.productA)) as [string, string];
      for (const who of [w.agent(w.ada), w.agent(w.sam), ...(await world.notMembersOfA())]) {
        expect(w.problem(await style(who, w.productA, first, second, { shape: 'straight' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      }
      expect(((await read(w.agent(w.ada), w.productA).expect(200)).body as { edges: unknown[] }).edges).toEqual([]);
    });

    it('answers 404 STATUS_NOT_FOUND for a status outside the catalog of the product, and 422 for a value outside the closed lists', async () => {
      const admin = await world.productAdminOf(w.productA);
      const [first, second] = (await statusesOf(w.productA)) as [string, string];
      const [ofB] = (await statusesOf(w.productB)) as [string];
      expect(w.problem(await style(admin, w.productA, first, ofB, { shape: 'curved' }).expect(404)).code).toBe('STATUS_NOT_FOUND');
      expect(w.problem(await style(admin, w.productA, 'not-an-id', second, { shape: 'curved' }).expect(404)).code).toBe('STATUS_NOT_FOUND');
      expect(w.problem(await style(admin, w.productA, first, second, { shape: 'wavy' }).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(w.problem(await style(admin, w.productA, first, second, { shape: 'curved', fromAnchor: 'middle' }).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(w.problem(await style(admin, w.productA, first, second, {}).expect(422)).code).toBe('VALIDATION_FAILED');
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const [first, second] = (await statusesOf(w.productA)) as [string, string];
      await style(await w.customer(), w.productA, first, second, { shape: 'straight' }).expect(401);
      await style(w.service(w.serviceKeyA), w.productA, first, second, { shape: 'straight' }).expect(401);
      await w.http.put(`/v1/products/${w.productA}/workflow-canvas/edges/${first}/${second}`).send({ shape: 'straight' }).expect(401);
      expect(((await read(await world.productAdminOf(w.productA), w.productA).expect(200)).body as { edges: unknown[] }).edges).toEqual([]);
    });
  });
});
