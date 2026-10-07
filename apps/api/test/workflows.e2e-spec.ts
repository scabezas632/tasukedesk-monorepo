import { workflowVersionListSchema, workflowVersionSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { PublishWorkflowVersion } from '../src/products/application/publish-workflow-version.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_PRODUCT, storeProduct, storeWorkflow } from './support/lettered-ids.js';
import { expectOk } from './support/result.js';
import { adminOf, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The versions of the flow of a product through the real app (ADR-0002, ADR-0017, ADR-0027): who reads and publishes them. The guard only authenticates; the use case
 * authorizes (golden rule 9): the PRODUCT_ADMIN of the product, and nobody else, the platform admin without a membership included (the mark does not run a product).
 */
describe('workflow versions through the app: /v1/products/:productId/workflow-versions', () => {
  const world = configurationWorld();
  const { w } = world;

  const list = (who: Headers, productId: string, query = '') => w.as(w.http.get(`/v1/products/${productId}/workflow-versions${query}`), who);
  const read = (who: Headers, productId: string, number: string | number) => w.as(w.http.get(`/v1/products/${productId}/workflow-versions/${number}`), who);
  type Page = { items: Array<{ id: string; number: number; transitionCount: number; publishedAt: string }>; nextCursor: string | null };
  type Version = { id: string; productId: string; number: number; transitions: Array<{ fromStatusId: string; toStatusId: string; conditions: { minimumRole: string | null; assigneeOnly: boolean; teamIds: string[] }; validators: string[] }> };
  const statusIds = async (productId: string) => (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot().statuses;
  /** Publishes versions 2 to `last` of the product, each one a graph of one edge through the REOPEN status. */
  const publishUpTo = async (productId: string, last: number): Promise<void> => {
    const statuses = await statusIds(productId);
    const reopen = statuses.find((s) => s.syncRole === 'REOPEN')?.id as string;
    const nuevo = statuses.find((s) => s.name === 'Nuevo')?.id as string;
    for (let basedOn = 1; basedOn < last; basedOn += 1) {
      expectOk(await w.app.get(PublishWorkflowVersion).execute({ actor: adminOf(productId), productId, basedOnVersion: basedOn, transitions: [{ fromStatusId: nuevo, toStatusId: reopen }] }));
    }
  };
  beforeEach(async () => {
    await publishUpTo(w.productA, 3); // versions 1 (the seed), 2 and 3
  });

  describe('listing the versions (PRODUCT_ADMIN of the product)', () => {
    it('lists the versions of the product newest first as the schema says, with how many edges each has and none of the edges', async () => {
      const res = await list(await world.productAdminOf(w.productA), w.productA).expect(200);
      expect(workflowVersionListSchema.parse(res.body)).toEqual(res.body);
      const page = res.body as Page;
      expect(page.items.map((v) => [v.number, v.transitionCount])).toEqual([[3, 1], [2, 1], [1, 11]]);
      expect(page.nextCursor).toBeNull();
      expect(JSON.stringify(res.body)).not.toContain('fromStatusId');
    });

    it('lists only the versions of that product', async () => {
      expect(((await list(await world.productAdminOf(w.productB), w.productB).expect(200)).body as Page).items.map((v) => v.number)).toEqual([1]);
    });

    it('pages by cursor: each version once, in order, and no cursor after the last page', async () => {
      const admin = await world.productAdminOf(w.productA);
      const first = (await list(admin, w.productA, '?limit=2').expect(200)).body as Page;
      expect(first.items.map((v) => v.number)).toEqual([3, 2]);
      const second = (await list(admin, w.productA, `?limit=2&cursor=${encodeURIComponent(first.nextCursor as string)}`).expect(200)).body as Page;
      expect(second.items.map((v) => v.number)).toEqual([1]);
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit over 100', '?limit=101'],
      ['a parameter nobody declared', '?productId=x'],
    ])('refuses %s with a 422 VALIDATION_FAILED', async (_, query) => {
      expect(w.problem(await list(await world.productAdminOf(w.productA), w.productA, query).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    });

    it('refuses a cursor the API did not make with a 422 INVALID_LIST_QUERY, without repeating it', async () => {
      const res = await list(await world.productAdminOf(w.productA), w.productA, '?cursor=not-a-cursor').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', detail: 'Invalid list query: cursor' });
      expect(JSON.stringify(res.body)).not.toContain('not-a-cursor');
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // an id with letters: its upper case is another text for the same id
      await storeWorkflow(w.app, LETTERED_PRODUCT);
      const res = await list(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase()).expect(200);
      expect((res.body as Page).items.map((v) => v.number)).toEqual([1]);
    });

    it('answers an empty page to a product admin of a product that has no version', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      expect(((await list(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT).expect(200)).body as Page).items).toEqual([]);
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, before it is known whether the product exists', async () => {
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await list(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await list(who, UNKNOWN).expect(403)).status).toBe(403);
      }
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await list(await w.customer(), w.productA).expect(401);
      await list(w.service(w.serviceKeyA), w.productA).expect(401);
      await w.http.get(`/v1/products/${w.productA}/workflow-versions`).expect(401);
    });
  });

  describe('reading one version (PRODUCT_ADMIN of the product)', () => {
    it('reads the seed in full as the schema says: its eleven edges by id, with the open-escalations validator on every way into SOLVED (golden rule 6)', async () => {
      const res = await read(await world.productAdminOf(w.productA), w.productA, 1).expect(200);
      expect(workflowVersionSchema.parse(res.body)).toEqual(res.body);
      const version = res.body as Version;
      const statuses = await statusIds(w.productA);
      const solved = statuses.find((s) => s.category === 'SOLVED')?.id;
      expect([version.productId, version.number, version.transitions.length]).toEqual([w.productA, 1, 11]);
      expect(version.transitions.filter((t) => t.toStatusId === solved).every((t) => t.validators.includes('NO_OPEN_ESCALATIONS'))).toBe(true);
      expect(version.transitions[0]).toEqual({ fromStatusId: statuses[0]?.id, toStatusId: statuses[1]?.id, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] }, validators: [] });
      expect(JSON.stringify(res.body)).not.toContain('"version"');
    });

    it('reads a later version as it was published, and the list tells the same version', async () => {
      const admin = await world.productAdminOf(w.productA);
      const version = (await read(admin, w.productA, 3).expect(200)).body as Version;
      expect(version.transitions).toHaveLength(1);
      expect(((await list(admin, w.productA).expect(200)).body as Page).items[0]).toMatchObject({ id: version.id, number: 3 });
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      await storeWorkflow(w.app, LETTERED_PRODUCT);
      expect(((await read(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase(), 1).expect(200)).body as Version).productId).toBe(LETTERED_PRODUCT);
    });

    it.each(['4', '0', '-1', '01', '1.5', 'one', 'ada%40example.test', '9007199254740993'])('answers 404 WORKFLOW_VERSION_NOT_FOUND for the version %s, without repeating it', async (number) => {
      const res = await read(await world.productAdminOf(w.productA), w.productA, number).expect(404);
      expect(w.problem(res)).toMatchObject({ code: 'WORKFLOW_VERSION_NOT_FOUND', status: 404 });
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included', async () => {
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await read(who, w.productA, 1).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await read(who, UNKNOWN, 1).expect(403)).status).toBe(403);
      }
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await read(await w.customer(), w.productA, 1).expect(401);
      await read(w.service(w.serviceKeyA), w.productA, 1).expect(401);
      await w.http.get(`/v1/products/${w.productA}/workflow-versions/1`).expect(401);
    });
  });
});
