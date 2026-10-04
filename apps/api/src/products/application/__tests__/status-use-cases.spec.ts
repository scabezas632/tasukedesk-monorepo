import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWorkflowRepository } from '../../../../test/in-memory/in-memory-workflow.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { InvalidStatusDataError, StatusArchiveNotAllowedError, StatusNameTakenError, StatusNotFoundError, StatusReferencedByWorkflowError } from '../../domain/status.errors.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import { Workflow } from '../../domain/workflow.js';
import { AddStatus } from '../add-status.js';
import { ArchiveStatus } from '../archive-status.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { RenameStatus } from '../rename-status.js';
import { SetDefaultNewStatus } from '../set-default-new-status.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';

const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', agentId: ADMIN_ID, platformAdmin: true, memberships: [], teamIds: [] };
const SERVICE: ActorRef = { type: 'SERVICE', productId: PRODUCT, apiKeyId: ADMIN_ID, scopes: ['tickets:read'] };
const SYSTEM: ActorRef = { type: 'SYSTEM', reason: 'scheduler' };
const adminOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' = 'PRODUCT_ADMIN'): ActorRef => ({ type: 'AGENT', agentId: ADMIN_ID, platformAdmin: false, memberships: [{ productId, role }], teamIds: [] });

describe('status use cases (ADR-0002, ADR-0017, ADR-0020)', () => {
  let catalogs: InMemoryStatusCatalogRepository;
  let workflows: InMemoryWorkflowRepository;
  let contexts: DefaultDomainContextFactory;
  let add: AddStatus;
  let rename: RenameStatus;
  let archive: ArchiveStatus;
  let setDefault: SetDefaultNewStatus;
  const admin = adminOf(PRODUCT);

  const idOf = async (name: string): Promise<string> => (await catalogs.findByProduct(PRODUCT)).unwrap().toSnapshot().statuses.find((s) => s.name === name)!.id;
  const snapshot = async () => (await catalogs.findByProduct(PRODUCT)).unwrap().toSnapshot();
  const events = () => catalogs.outbox.map((e) => e.type);

  beforeEach(async () => {
    catalogs = new InMemoryStatusCatalogRepository();
    workflows = new InMemoryWorkflowRepository();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const [policy, uow] = [new ProductConfigurationPolicy(), new InMemoryUnitOfWork()];
    add = new AddStatus(catalogs, policy, uow, contexts);
    rename = new RenameStatus(catalogs, policy, uow, contexts);
    archive = new ArchiveStatus(catalogs, workflows, policy, uow, contexts);
    setDefault = new SetDefaultNewStatus(catalogs, policy, uow, contexts);
    const system = contexts.create({ actor: { type: 'SYSTEM', reason: 'seed' } });
    const seeded = StatusCatalog.seed(PRODUCT, system);
    expectOk(await catalogs.save(seeded.catalog));
    expectOk(await workflows.save(Workflow.seedDefault(PRODUCT, seeded.ids, seeded.catalog, system))); // every product is born with version 1
    catalogs.outbox.length = 0;
    workflows.outbox.length = 0;
  });

  describe('AddStatus', () => {
    it('adds the status, answering its id, with an event stamped with the acting admin and the correlation', async () => {
      const { statusId } = expectOk(await add.execute({ actor: admin, productId: PRODUCT, name: 'Esperando proveedor', category: 'WAITING_CUSTOMER', correlationId: 'corr-1' }));
      expect((await snapshot()).statuses.at(-1)).toMatchObject({ id: statusId, name: 'Esperando proveedor', category: 'WAITING_CUSTOMER', archived: false, syncRole: null });
      expect(catalogs.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['products.status-added', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { productId: PRODUCT, statusId, statusCategory: 'WAITING_CUSTOMER' }],
      ]);
    });

    it.each<[string, { name: string; category: string }, abstract new (...args: never[]) => DomainError]>([
      ['a blank name', { name: ' ', category: 'OPEN' }, InvalidStatusDataError],
      ['a category outside the fixed set', { name: 'Triage', category: 'PENDING_TRIAGE' }, InvalidStatusDataError],
      ['a name an active status already has', { name: 'resuelto', category: 'SOLVED' }, StatusNameTakenError],
    ])('rejects %s, writing nothing', async (_, input, error) => {
      expectErr(await add.execute({ actor: admin, productId: PRODUCT, ...input }), error);
      expect(events()).toEqual([]);
    });
  });

  describe('RenameStatus', () => {
    it('renames, keeping the category: the name is data, the category is the contract', async () => {
      const id = await idOf('Esperando cliente');
      expectOk(await rename.execute({ actor: admin, productId: PRODUCT, statusId: id, name: 'A la espera del cliente' }));
      expect((await snapshot()).statuses.find((s) => s.id === id)).toMatchObject({ name: 'A la espera del cliente', category: 'WAITING_CUSTOMER' });
      expect(events()).toEqual(['products.status-renamed']);
    });

    it('rejects an unknown status and a name that is taken, writing nothing', async () => {
      expectErr(await rename.execute({ actor: admin, productId: PRODUCT, statusId: GHOST, name: 'X' }), StatusNotFoundError);
      expectErr(await rename.execute({ actor: admin, productId: PRODUCT, statusId: await idOf('Cerrado'), name: 'Resuelto' }), StatusNameTakenError);
      expect(events()).toEqual([]);
    });
  });

  describe('ArchiveStatus', () => {
    it('archives a status that is not needed, and keeps it in the catalog', async () => {
      const { statusId } = expectOk(await add.execute({ actor: admin, productId: PRODUCT, name: 'Extra', category: 'OPEN' }));
      catalogs.outbox.length = 0;
      expectOk(await archive.execute({ actor: admin, productId: PRODUCT, statusId }));
      expect((await snapshot()).statuses.find((s) => s.id === statusId)).toMatchObject({ archived: true });
      expect(events()).toEqual(['products.status-archived']);
    });

    // ADR-0027: a published version is never rewritten, so a status it points at must leave the flow first (a new version
    // without it), then it can be archived. Only the CURRENT version counts: the older ones are history.
    describe('a status the workflow points at', () => {
      const publishVersion = async (basedOn: number | null, edges: ReadonlyArray<readonly [string, string]>): Promise<void> => {
        const catalog = (await catalogs.findByProduct(PRODUCT)).unwrap();
        const input = { productId: PRODUCT, basedOn, transitions: edges.map(([fromStatusId, toStatusId]) => ({ fromStatusId, toStatusId })) };
        expectOk(await workflows.save(expectOk(Workflow.publish(input, catalog, contexts.create({ actor: { type: 'SYSTEM', reason: 'seed' } })))));
      };
      const extraStatus = async (): Promise<string> => {
        const { statusId } = expectOk(await add.execute({ actor: admin, productId: PRODUCT, name: 'Extra', category: 'OPEN' }));
        catalogs.outbox.length = 0;
        return statusId;
      };

      it.each([
        ['as the destination of a transition', true],
        ['as the origin of a transition', false],
      ])('refuses to archive it when the current version points at it %s, writing nothing', async (_, asDestination) => {
        const extra = await extraStatus();
        const inProgress = await idOf('En progreso');
        await publishVersion(1, [asDestination ? [inProgress, extra] : [extra, inProgress]]);
        expectErr(await archive.execute({ actor: admin, productId: PRODUCT, statusId: extra }), StatusReferencedByWorkflowError);
        expect((await snapshot()).statuses.find((s) => s.id === extra)).toMatchObject({ archived: false });
        expect(events()).toEqual([]);
      });

      it('archives it once a version without it is published, and does not mind the older versions that still point at it', async () => {
        const extra = await extraStatus();
        const [nuevo, inProgress] = [await idOf('Nuevo'), await idOf('En progreso')];
        await publishVersion(1, [[inProgress, extra]]); // version 2 points at it
        await publishVersion(2, [[nuevo, inProgress]]); // version 3 does not
        expectOk(await archive.execute({ actor: admin, productId: PRODUCT, statusId: extra }));
        expect((await snapshot()).statuses.find((s) => s.id === extra)).toMatchObject({ archived: true });
      });
    });

    it.each([
      ['the default NEW status', 'Nuevo', 'DEFAULT_NEW'],
      ['a status that holds a sync role', 'En revisión interna', 'SYNC_ROLE'],
      ['the last status of its category', 'Resuelto', 'LAST_IN_CATEGORY'],
    ])('refuses %s, writing nothing', async (_, name, reason) => {
      const error = expectErr(await archive.execute({ actor: admin, productId: PRODUCT, statusId: await idOf(name) }), StatusArchiveNotAllowedError);
      expect(error.reason).toBe(reason);
      expect(events()).toEqual([]);
    });
  });

  describe('SetDefaultNewStatus', () => {
    it('moves the default to another NEW status', async () => {
      const { statusId } = expectOk(await add.execute({ actor: admin, productId: PRODUCT, name: 'Recibido', category: 'NEW' }));
      expectOk(await setDefault.execute({ actor: admin, productId: PRODUCT, statusId }));
      expect((await snapshot()).defaultNewStatusId).toBe(statusId);
      expect(events()).toEqual(['products.status-added', 'products.default-new-status-changed']);
    });

    it('rejects a status that is not in category NEW', async () => {
      expect(expectErr(await setDefault.execute({ actor: admin, productId: PRODUCT, statusId: await idOf('Resuelto') }), InvalidStatusDataError).field).toBe('category');
    });
  });

  // ADR-0017: only the PRODUCT_ADMIN of THAT product. The policy answers before anything is read, so a stranger learns
  // nothing about which products or statuses exist (golden rules 3 and 9).
  describe.each([
    ['AddStatus', (actor: ActorRef, productId: string) => add.execute({ actor, productId, name: 'Extra', category: 'OPEN' })],
    ['RenameStatus', (actor: ActorRef, productId: string) => rename.execute({ actor, productId, statusId: GHOST, name: 'Extra' })],
    ['ArchiveStatus', (actor: ActorRef, productId: string) => archive.execute({ actor, productId, statusId: GHOST })],
    ['SetDefaultNewStatus', (actor: ActorRef, productId: string) => setDefault.execute({ actor, productId, statusId: GHOST })],
  ])('%s authorization', (_, run) => {
    it.each([
      ['a SUPERVISOR of the product', adminOf(PRODUCT, 'SUPERVISOR')],
      ['a PRODUCT_ADMIN of another product', adminOf(OTHER_PRODUCT)],
      ['a platform admin without a membership', PLATFORM_ADMIN],
      ['a service', SERVICE],
      ['the system', SYSTEM],
    ])('rejects %s, writing nothing', async (_who, actor) => {
      expectErr(await run(actor, PRODUCT), ProductAdministrationNotAllowedError);
      expect(events()).toEqual([]);
    });

    it('tells a stranger nothing about a product that does not exist, and a product admin that it does not exist', async () => {
      expectErr(await run(adminOf(OTHER_PRODUCT), GHOST), ProductAdministrationNotAllowedError);
      expectErr(await run(adminOf(GHOST), GHOST), ProductNotFoundError);
    });
  });

  it('hands a concurrency conflict back instead of overwriting the other admin', async () => {
    vi.spyOn(catalogs, 'save').mockResolvedValue(Err(new ConcurrencyError('StatusCatalog', PRODUCT)));
    expectErr(await add.execute({ actor: admin, productId: PRODUCT, name: 'Extra', category: 'OPEN' }), ConcurrencyError);
  });
});
