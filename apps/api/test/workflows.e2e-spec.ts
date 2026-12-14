import { automationRuleCreatedSchema, workflowAutomationCheckSchema, workflowVersionListSchema, workflowVersionPublishedSchema, workflowVersionSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { ArchiveStatus } from '../src/products/application/archive-status.js';
import { PublishWorkflowVersion } from '../src/products/application/publish-workflow-version.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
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
      expect(page.items.map((v) => [v.number, v.transitionCount])).toEqual([[3, 1], [2, 1], [1, 13]]);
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

    it('refuses everybody who holds no role in the product (403), the platform admin without a membership included, before it is known whether the product exists', async () => {
      for (const who of await world.notMembersOfA()) {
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
    it('reads the seed in full as the schema says: its thirteen edges by id, with the open-escalations validator on every way into SOLVED (golden rule 6)', async () => {
      const res = await read(await world.productAdminOf(w.productA), w.productA, 1).expect(200);
      expect(workflowVersionSchema.parse(res.body)).toEqual(res.body);
      const version = res.body as Version;
      const statuses = await statusIds(w.productA);
      const solved = statuses.find((s) => s.category === 'SOLVED')?.id;
      expect([version.productId, version.number, version.transitions.length]).toEqual([w.productA, 1, 13]);
      expect(solved).toBeDefined(); // without a SOLVED status the check below would hold for no edge at all
      expect(version.transitions.length).toBeGreaterThan(0);
      const intoSolved = version.transitions.filter((t) => t.toStatusId === solved);
      expect(intoSolved.length).toBeGreaterThan(0);
      expect(intoSolved.every((t) => t.validators.includes('NO_OPEN_ESCALATIONS'))).toBe(true);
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

    it('refuses everybody who holds no role in the product (403), the platform admin without a membership included', async () => {
      for (const who of await world.notMembersOfA()) {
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

  describe('publishing a version (PRODUCT_ADMIN of the product)', () => {
    const publish = (who: Headers, productId: string, body: unknown) => w.as(w.http.post(`/v1/products/${productId}/workflow-versions`), who).send(body as object);
    const named = async (productId: string) => {
      const statuses = await statusIds(productId);
      const id = (name: string) => statuses.find((s) => s.name === name)?.id as string;
      return { nuevo: id('Nuevo'), progreso: id('En progreso'), espera: id('Esperando cliente'), resuelto: id('Resuelto'), cerrado: id('Cerrado'), statuses };
    };
    const body = async (overrides: Record<string, unknown> = {}) => {
      const s = await named(w.productA);
      return {
        basedOnVersion: 3,
        transitions: [
          { fromStatusId: s.nuevo, toStatusId: s.progreso },
          { fromStatusId: s.progreso, toStatusId: s.resuelto, validators: ['NO_OPEN_ESCALATIONS'], conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: true } },
        ],
        ...overrides,
      };
    };
    const currentNumber = async (productId = w.productA): Promise<number> => ((await list(await world.productAdminOf(productId), productId, '?limit=1').expect(200)).body as Page).items[0]?.number as number;

    it('publishes the next version on top of the one the admin edited: 201 with its number; the version is stored whole, the older ones untouched, and it is audited with ids and numbers', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const before = (await read(admin.headers, w.productA, 3).expect(200)).body;
      const res = await publish(admin.headers, w.productA, await body()).expect(201);
      expect(workflowVersionPublishedSchema.parse(res.body)).toEqual({ number: 4 });
      const version = (await read(admin.headers, w.productA, 4).expect(200)).body as Version;
      expect(version.transitions.map((t) => [t.validators, t.conditions])).toEqual([
        [[], { minimumRole: null, assigneeOnly: false, teamIds: [] }],
        [['NO_OPEN_ESCALATIONS'], { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: [] }],
      ]);
      expect((await read(admin.headers, w.productA, 3).expect(200)).body).toEqual(before);
      expect(await currentNumber()).toBe(4);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Workflow', version.id));
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([
        ['products.workflow-version-published', { productId: w.productA, workflowId: version.id, from: 3, to: 4 }, { type: 'AGENT', id: admin.id }],
      ]);
    });

    it('accepts conditions on the teams of the product', async () => {
      const s = await named(w.productA);
      const team = fromBinary((await w.connection.collection('teams').findOne({ productId: toBinary(w.productA), level: 2 }))?._id as never);
      await publish(await world.productAdminOf(w.productA), w.productA, await body({ transitions: [{ fromStatusId: s.nuevo, toStatusId: s.progreso, conditions: { teamIds: [team] } }] })).expect(201);
      expect(((await read(await world.productAdminOf(w.productA), w.productA, 4).expect(200)).body as Version).transitions[0]?.conditions.teamIds).toEqual([team]);
    });

    it('takes every id in any spelling and stores the canonical one', async () => {
      const s = await named(w.productA);
      const loud = { basedOnVersion: 3, transitions: [{ fromStatusId: s.nuevo.toUpperCase(), toStatusId: s.progreso.toUpperCase() }] };
      await publish(await world.productAdminOf(w.productA), w.productA.toUpperCase(), loud).expect(201);
      const version = (await read(await world.productAdminOf(w.productA), w.productA, 4).expect(200)).body as Version;
      expect([version.productId, version.transitions[0]?.fromStatusId, version.transitions[0]?.toStatusId]).toEqual([w.productA, s.nuevo, s.progreso]);
    });

    it('answers 409 CONCURRENT_MODIFICATION for a version based on one that is no longer the current one: the other admin got there first, and nothing is written', async () => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await publish(admin, w.productA, await body({ basedOnVersion: 2 })).expect(409))).toMatchObject({ code: 'CONCURRENT_MODIFICATION', status: 409 });
      expect(w.problem(await publish(admin, w.productA, await body({ basedOnVersion: 9 })).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
      expect(await currentNumber()).toBe(3);
    });

    it('answers 422 SOLVED_TRANSITION_REQUIRES_VALIDATOR for a way into SOLVED without the open-escalations validator (golden rule 6), publishing nothing', async () => {
      const s = await named(w.productA);
      const res = await publish(await world.productAdminOf(w.productA), w.productA, await body({ transitions: [{ fromStatusId: s.nuevo, toStatusId: s.progreso }, { fromStatusId: s.progreso, toStatusId: s.resuelto }] })).expect(422);
      expect(w.problem(res).code).toBe('SOLVED_TRANSITION_REQUIRES_VALIDATOR');
      expect(await currentNumber()).toBe(3);
    });

    it('answers 422 REOPEN_STATUS_NOT_REFERENCED for a version that does not reference the status with the REOPEN role (ADR-0035), publishing nothing', async () => {
      const s = await named(w.productA);
      expect(w.problem(await publish(await world.productAdminOf(w.productA), w.productA, await body({ transitions: [{ fromStatusId: s.nuevo, toStatusId: s.espera }] })).expect(422)).code).toBe('REOPEN_STATUS_NOT_REFERENCED');
      expect(await currentNumber()).toBe(3);
    });

    it('answers 422 TRANSITION_STATUS_NOT_AVAILABLE for an edge at a status that does not exist, one of another product and one that was archived', async () => {
      const s = await named(w.productA);
      const admin = await world.productAdminOf(w.productA);
      const ofB = (await named(w.productB)).nuevo;
      const spare = ((await w.as(w.http.post(`/v1/products/${w.productA}/statuses`), admin).send({ name: 'Temporal', category: 'OPEN' }).expect(201)).body as { id: string }).id;
      expectOk(await w.app.get(ArchiveStatus).execute({ actor: adminOf(w.productA), productId: w.productA, statusId: spare }));
      for (const target of [UNKNOWN, ofB, spare]) {
        const res = await publish(admin, w.productA, await body({ transitions: [{ fromStatusId: s.nuevo, toStatusId: s.progreso }, { fromStatusId: s.progreso, toStatusId: target }] })).expect(422);
        expect(w.problem(res).code).toBe('TRANSITION_STATUS_NOT_AVAILABLE');
      }
      expect(await currentNumber()).toBe(3);
    });

    it('answers 422 INVALID_WORKFLOW_DATA for a team of another product or one that does not exist, an edge from a status to itself and an edge twice, publishing nothing', async () => {
      const s = await named(w.productA);
      const admin = await world.productAdminOf(w.productA);
      const bTeam = fromBinary((await w.connection.collection('teams').findOne({ productId: toBinary(w.productB) }))?._id as never);
      const edge = { fromStatusId: s.nuevo, toStatusId: s.progreso };
      for (const transitions of [
        [{ ...edge, conditions: { teamIds: [bTeam] } }],
        [{ ...edge, conditions: { teamIds: [UNKNOWN] } }],
        [{ fromStatusId: s.nuevo, toStatusId: s.nuevo }, edge],
        [edge, edge],
      ]) {
        expect(w.problem(await publish(admin, w.productA, await body({ transitions })).expect(422)).code).toBe('INVALID_WORKFLOW_DATA');
      }
      expect(await currentNumber()).toBe(3);
    });

    it.each([
      ['no basis version', { basedOnVersion: undefined }],
      ['a basis version of zero', { basedOnVersion: 0 }],
      ['no edges', { transitions: [] }],
      ['a number in the body', { number: 4 }],
      ['a product in the body', { productId: UNKNOWN }],
      ['an edge with an id that is not a UUID', { transitions: [{ fromStatusId: 'nuevo', toStatusId: UNKNOWN }] }],
      ['an edge with a role outside the roles of a product', { transitions: [{ fromStatusId: UNKNOWN, toStatusId: UNKNOWN, conditions: { minimumRole: 'ROOT' } }] }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), publishing nothing', async (_, overrides) => {
      expect(w.problem(await publish(await world.productAdminOf(w.productA), w.productA, await body(overrides)).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await currentNumber()).toBe(3);
    });

    it('answers 404 PRODUCT_NOT_FOUND to a product admin of a product that has no catalog', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      const s = await named(w.productA);
      expect(w.problem(await publish(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT, { basedOnVersion: 1, transitions: [{ fromStatusId: s.nuevo, toStatusId: s.progreso }] }).expect(404)).code).toBe('PRODUCT_NOT_FOUND');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, publishing nothing', async () => {
      const payload = await body();
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await publish(who, w.productA, payload).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await publish(who, UNKNOWN, payload).expect(403)).status).toBe(403);
      }
      expect(await currentNumber()).toBe(3);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const payload = await body();
      await publish(await w.customer(), w.productA, payload).expect(401);
      await publish(w.service(w.serviceKeyA), w.productA, payload).expect(401);
      await w.http.post(`/v1/products/${w.productA}/workflow-versions`).send(payload).expect(401);
    });
  });

  // ADR-0144 §5: the current version is 3, whose only edge goes from the initial status to the REOPEN one.
  describe('asking which automation rules a draft would stop (PRODUCT_ADMIN of the product)', () => {
    const check = (who: Headers, productId: string, transitions: unknown) => w.as(w.http.post(`/v1/products/${productId}/workflow-versions/automation-check`), who).send({ transitions });
    const rule = async (admin: Headers, name: string, statusId: string, enabled = true): Promise<string> => {
      const body = { name, enabled, trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_STATUS', statusId }], stopProcessing: false };
      return automationRuleCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${w.productA}/automation-rules`), admin).send(body).expect(201)).body).id;
    };

    it('answers the enabled ones with their name and the statuses they stop working from, and publishes nothing', async () => {
      const admin = await world.productAdminOf(w.productA);
      const statuses = await statusIds(w.productA);
      const nuevo = statuses.find((s) => s.name === 'Nuevo')?.id as string;
      const reopen = statuses.find((s) => s.syncRole === 'REOPEN')?.id as string;
      const id = await rule(admin, 'Al llegar', reopen);
      await rule(admin, 'Apagada', reopen, false);

      const same = await check(admin, w.productA, [{ fromStatusId: nuevo, toStatusId: reopen }]).expect(200);
      expect(workflowAutomationCheckSchema.parse(same.body)).toEqual({ items: [] });
      for (const draft of [[{ fromStatusId: reopen, toStatusId: nuevo }], [{ fromStatusId: nuevo, toStatusId: reopen, conditions: { assigneeOnly: true } }]]) {
        const res = await check(admin, w.productA, draft).expect(200);
        expect(workflowAutomationCheckSchema.parse(res.body)).toEqual({ items: [{ id, name: 'Al llegar', statusIds: [nuevo] }] });
      }
      expect(((await list(admin, w.productA).expect(200)).body as Page).items[0]?.number).toBe(3);
    });

    it('refuses a draft that could not be published with the code publishing it answers, and everybody who does not administer the product', async () => {
      const nuevo = (await statusIds(w.productA)).find((s) => s.name === 'Nuevo')?.id as string;
      const draft = [{ fromStatusId: nuevo, toStatusId: UNKNOWN }];
      expect(w.problem(await check(await world.productAdminOf(w.productA), w.productA, draft).expect(422)).code).toBe('TRANSITION_STATUS_NOT_AVAILABLE');
      expect(w.problem(await check(await world.productAdminOf(w.productA), w.productA, []).expect(422)).code).toBe('VALIDATION_FAILED');
      for (const who of await world.notAdminsOfA()) expect(w.problem(await check(who, w.productA, draft).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      await check(await w.customer(), w.productA, draft).expect(401);
    });
  });
});
