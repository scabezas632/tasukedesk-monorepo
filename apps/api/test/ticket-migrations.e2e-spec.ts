import { startedTicketMigrationSchema, ticketMigrationPreviewSchema, ticketMigrationSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { PublishWorkflowVersion } from '../src/products/application/publish-workflow-version.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { expectOk } from './support/result.js';
import { adminOf, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The pass of the tickets of a product to the current version of its workflow through the real app (ADR-0142 §8): who previews, starts and reads it. The guard only
 * authenticates; the use case authorizes (golden rule 9): the PRODUCT_ADMIN of the product and nobody else.
 */
describe('ticket migrations through the app: /v1/products/:productId/ticket-migrations', () => {
  const world = configurationWorld();
  const { w } = world;

  const preview = (who: Headers, productId: string) => w.as(w.http.get(`/v1/products/${productId}/ticket-migrations/preview`), who);
  const start = (who: Headers, productId: string, body: object) => w.as(w.http.post(`/v1/products/${productId}/ticket-migrations`).send(body), who);
  const read = (who: Headers, productId: string, migrationId: string) => w.as(w.http.get(`/v1/products/${productId}/ticket-migrations/${migrationId}`), who);
  const reopenStatus = async (productId: string): Promise<string> => {
    const statuses = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot().statuses;
    return statuses.find((status) => status.syncRole === 'REOPEN')?.id as string;
  };

  beforeEach(async () => {
    // Versions 1 (the seed), 2 and 3, each of one edge through the REOPEN status.
    const statuses = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot().statuses;
    const reopen = statuses.find((status) => status.syncRole === 'REOPEN')?.id as string;
    const nuevo = statuses.find((status) => status.name === 'Nuevo')?.id as string;
    for (let basedOn = 1; basedOn < 3; basedOn += 1) {
      expectOk(await w.app.get(PublishWorkflowVersion).execute({ actor: adminOf(w.productA), productId: w.productA, basedOnVersion: basedOn, transitions: [{ fromStatusId: nuevo, toStatusId: reopen }] }));
    }
  });

  it('previews the current version with no ticket to pass, as the schema says', async () => {
    const res = await preview(await world.productAdminOf(w.productA), w.productA).expect(200);
    expect(ticketMigrationPreviewSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({ toVersion: 3, ticketCount: 0, statusesToMap: [], runningMigrationId: null, latestMigrationId: null });
  });

  it('starts a pass (202 with its id), then reads it as the schema says, and a second one while it runs is refused or, once it ended, accepted', async () => {
    const admin = await world.productAdminOf(w.productA);
    const started = await start(admin, w.productA, { toVersion: 3, statusMapping: [] }).expect(202);
    const { id } = startedTicketMigrationSchema.parse(started.body);

    const res = await read(admin, w.productA, id).expect(200);
    const pass = ticketMigrationSchema.parse(res.body);
    expect(pass).toMatchObject({ id, productId: w.productA, toVersion: 3, ticketCount: 0, passedCount: 0, refusedCount: 0, refused: [] });
    expect(['RUNNING', 'COMPLETED']).toContain(pass.state); // the scheduler of the app may already have run it: there is nothing to pass
    const again = await start(admin, w.productA, { toVersion: 3, statusMapping: [] });
    expect([202, 409]).toContain(again.status);
    if (again.status === 409) {
      expect(w.problem(again)).toMatchObject({ code: 'TICKET_MIGRATION_IN_PROGRESS' });
      expect(again.body).toMatchObject({ migrationId: id }); // an extension member: the problem schema strips it
    }
  });

  it('refuses a version that is no longer the current one with 409 CONCURRENT_MODIFICATION, like publishing', async () => {
    const res = await start(await world.productAdminOf(w.productA), w.productA, { toVersion: 2, statusMapping: [] }).expect(409);
    expect(w.problem(res)).toMatchObject({ status: 409, code: 'CONCURRENT_MODIFICATION' });
  });

  it('refuses a destination that is not a status of the product with 422 INVALID_STATUS_MAPPING, naming the status and the reason', async () => {
    const reopen = await reopenStatus(w.productA);
    const res = await start(await world.productAdminOf(w.productA), w.productA, { toVersion: 3, statusMapping: [{ fromStatusId: reopen, toStatusId: UNKNOWN }] }).expect(422);
    expect(w.problem(res)).toMatchObject({ status: 422, code: 'INVALID_STATUS_MAPPING', reason: 'STATUS_UNKNOWN' });
    expect(res.body).toMatchObject({ statusId: UNKNOWN }); // an extension member: the problem schema strips it
  });

  it.each([
    ['a body that is not a request', { toVersion: 'x' }],
    ['a field nobody declared', { toVersion: 3, statusMapping: [], extra: true }],
    ['a mapping without ids', { toVersion: 3, statusMapping: [{ fromStatusId: 'nope', toStatusId: 'nope' }] }],
  ])('refuses %s with a 422 VALIDATION_FAILED', async (_, body) => {
    expect(w.problem(await start(await world.productAdminOf(w.productA), w.productA, body).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  });

  it('answers 404 for a pass that does not exist, is another product\'s or whose id is not one', async () => {
    const admin = await world.productAdminOf(w.productA);
    expect(w.problem(await read(admin, w.productA, UNKNOWN).expect(404))).toMatchObject({ code: 'TICKET_MIGRATION_NOT_FOUND' });
    expect(w.problem(await read(admin, w.productA, 'not-an-id').expect(404))).toMatchObject({ code: 'TICKET_MIGRATION_NOT_FOUND' });
    const started = await start(admin, w.productA, { toVersion: 3, statusMapping: [] }).expect(202);
    const other = await world.productAdminOf(w.productB);
    expect(w.problem(await read(other, w.productB, (started.body as { id: string }).id).expect(404))).toMatchObject({ code: 'TICKET_MIGRATION_NOT_FOUND' });
  });

  it('is the PRODUCT_ADMIN of the product\'s alone: everybody else gets 403 on each route, the product existing or not', async () => {
    for (const who of await world.notMembersOfA()) {
      expect(w.problem(await preview(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await start(who, w.productA, { toVersion: 3, statusMapping: [] }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await read(who, w.productA, UNKNOWN).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      await preview(who, UNKNOWN).expect(403);
    }
  });

  it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
    await preview(await w.customer(), w.productA).expect(401);
    await start(w.service(w.serviceKeyA), w.productA, { toVersion: 3, statusMapping: [] }).expect(401);
    await w.http.get(`/v1/products/${w.productA}/ticket-migrations/preview`).expect(401);
  });
});
