import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryWorkflowCanvasLayoutRepository } from '../../../../test/in-memory/in-memory-workflow-canvas-layout.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import { StatusNotFoundError } from '../../domain/status.errors.js';
import { InvalidWorkflowDataError } from '../../domain/workflow.errors.js';
import { GetWorkflowCanvas } from '../get-workflow-canvas.js';
import { MoveWorkflowCanvasNode } from '../move-workflow-canvas-node.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';

const PRODUCT = '00000000-0000-7000-8000-00000000ab0a'; // an id WITH letters: its upper case is another text
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const GHOST_STATUS = '00000000-0000-7000-8000-0000000000ee';
const agentWith = (...memberships: Array<[string, ProductRole]>): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  tenantAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds: [],
});
const platformAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-00000000ad03', scopes: ['tickets:read'] };

/** ADR-0093: the canvas layout of the workflow, read by every member of the product (ADR-0038) and arranged node by node by its PRODUCT_ADMIN (ADR-0017). */
describe('the workflow canvas layout: GetWorkflowCanvas and MoveWorkflowCanvasNode', () => {
  let catalogs: InMemoryStatusCatalogRepository;
  let layouts: InMemoryWorkflowCanvasLayoutRepository;
  let read: GetWorkflowCanvas;
  let move: MoveWorkflowCanvasNode;
  let statusIds: string[];
  let contexts: DefaultDomainContextFactory;

  beforeEach(async () => {
    catalogs = new InMemoryStatusCatalogRepository();
    layouts = new InMemoryWorkflowCanvasLayoutRepository();
    read = new GetWorkflowCanvas(catalogs, layouts, new ProductMemberReadPolicy());
    move = new MoveWorkflowCanvasNode(catalogs, layouts, new ProductConfigurationPolicy());
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const catalog = StatusCatalog.seed(PRODUCT, ctx).catalog;
    expectOk(await catalogs.save(catalog));
    statusIds = catalog.toSnapshot().statuses.map((status) => status.id);
  });

  describe('moving a node', () => {
    it('stores the position of the node for the PRODUCT_ADMIN of the product, by any spelling of the ids', async () => {
      const [first] = statusIds as [string];
      expectOk(await move.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT.toUpperCase(), statusId: first.toUpperCase(), x: 120, y: -35.5 }));
      expect((await layouts.findByProduct(PRODUCT)).positionsOf([first])).toEqual(new Map([[first, { x: 120, y: -35.5 }]]));
    });

    it('moves an archived status too: the canvas still draws it while an edge leaves it', async () => {
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
      const catalog = (await catalogs.findByProduct(PRODUCT)).unwrap();
      const added = expectOk(catalog.addStatus({ name: 'Parked', category: 'ON_HOLD' }, ctx));
      expectOk(catalog.archiveStatus(added, ctx));
      expectOk(await catalogs.save(catalog));
      expectOk(await move.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT, statusId: added, x: 1, y: 1 }));
      const view = expectOk(await read.execute({ actor: agentWith([PRODUCT, 'AGENT']), productId: PRODUCT }));
      expect(view.nodes).toEqual([{ statusId: added, x: 1, y: 1 }]);
    });

    it.each<[string, ActorRef]>([
      ['an AGENT of the product', agentWith([PRODUCT, 'AGENT'])],
      ['a SUPERVISOR of the product', agentWith([PRODUCT, 'SUPERVISOR'])],
      ['a PRODUCT_ADMIN of another product', agentWith([OTHER, 'PRODUCT_ADMIN'])],
      ['a platform admin without a membership', platformAdmin],
      ['a service', service],
    ])('refuses %s before any store is asked', async (_, actor) => {
      const asked = vi.spyOn(catalogs, 'findByProduct');
      const placed = vi.spyOn(layouts, 'placeNode');
      expectErr(await move.execute({ actor, productId: PRODUCT, statusId: statusIds[0] ?? '', x: 1, y: 1 }), ProductAdministrationNotAllowedError);
      expect(asked).not.toHaveBeenCalled();
      expect(placed).not.toHaveBeenCalled();
    });

    it('refuses a status that is not in the catalog of the product, and writes nothing', async () => {
      const placed = vi.spyOn(layouts, 'placeNode');
      expectErr(await move.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT, statusId: GHOST_STATUS, x: 1, y: 1 }), StatusNotFoundError);
      expectErr(await move.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT, statusId: 'not-an-id', x: 1, y: 1 }), StatusNotFoundError);
      expect(placed).not.toHaveBeenCalled();
    });

    it('refuses coordinates out of range, and writes nothing', async () => {
      const placed = vi.spyOn(layouts, 'placeNode');
      const error = expectErr(await move.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT, statusId: statusIds[0] ?? '', x: 1e9, y: 0 }), InvalidWorkflowDataError);
      expect(error.field).toBe('position');
      expect(placed).not.toHaveBeenCalled();
    });

    it('answers "not found" for a product without a catalog', async () => {
      expectErr(await move.execute({ actor: agentWith([OTHER, 'PRODUCT_ADMIN']), productId: OTHER, statusId: statusIds[0] ?? '', x: 1, y: 1 }), ProductNotFoundError);
    });
  });

  describe('reading the layout', () => {
    it.each<[string, ProductRole]>([['an AGENT', 'AGENT'], ['a SUPERVISOR', 'SUPERVISOR'], ['a PRODUCT_ADMIN', 'PRODUCT_ADMIN']])('answers the stored nodes to %s of the product (ADR-0038)', async (_, role) => {
      const [first, second] = statusIds as [string, string];
      await layouts.placeNode(PRODUCT, first, { x: 10, y: 20 });
      await layouts.placeNode(PRODUCT, second, { x: 30, y: 40 });
      const view = expectOk(await read.execute({ actor: agentWith([PRODUCT, role]), productId: PRODUCT.toUpperCase() }));
      expect(view).toEqual({ productId: PRODUCT, nodes: [{ statusId: first, x: 10, y: 20 }, { statusId: second, x: 30, y: 40 }] });
    });

    it('ignores the stored position of a status the catalog does not hold', async () => {
      await layouts.placeNode(PRODUCT, GHOST_STATUS, { x: 1, y: 1 });
      expect(expectOk(await read.execute({ actor: agentWith([PRODUCT, 'AGENT']), productId: PRODUCT })).nodes).toEqual([]);
    });

    it.each<[string, ActorRef]>([
      ['a PRODUCT_ADMIN of another product', agentWith([OTHER, 'PRODUCT_ADMIN'])],
      ['a platform admin without a membership', platformAdmin],
      ['a service', service],
    ])('refuses %s before any store is asked', async (_, actor) => {
      const asked = vi.spyOn(layouts, 'findByProduct');
      const catalogAsked = vi.spyOn(catalogs, 'findByProduct');
      expectErr(await read.execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError);
      expect(asked).not.toHaveBeenCalled();
      expect(catalogAsked).not.toHaveBeenCalled();
    });

    it('answers "not found" for a product without a catalog', async () => {
      expectErr(await read.execute({ actor: agentWith([OTHER, 'AGENT']), productId: OTHER }), ProductNotFoundError);
    });
  });
});
