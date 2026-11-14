import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import { GetStatusCatalog } from '../get-status-catalog.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-00000000ab0a'; // an id WITH letters: its upper case is another text
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const agentWith = (...memberships: Array<[string, ProductRole]>): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  tenantAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds: [],
});

/**
 * Reading the status catalog (ADR-0017, ADR-0027): the statuses are configuration of the product, so they are read by everybody who holds a role in the product (ADR-0038). The catalog is one aggregate per product (never a list to page), so it is read through its repository; the policy answers before the store is asked.
 */
describe('reading the status catalog: GetStatusCatalog', () => {
  let catalogs: InMemoryStatusCatalogRepository;
  let get: GetStatusCatalog;

  beforeEach(async () => {
    catalogs = new InMemoryStatusCatalogRepository();
    get = new GetStatusCatalog(catalogs, new ProductMemberReadPolicy());
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    expectOk(await catalogs.save(StatusCatalog.seed(PRODUCT, ctx).catalog));
  });

  it('tells the seven statuses with their category, whether they are archived and their sync role, and the default NEW one, without bookkeeping', async () => {
    const view = expectOk(await get.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT }));
    const stored = (await catalogs.findByProduct(PRODUCT)).unwrap().toSnapshot();
    expect(view.productId).toBe(PRODUCT);
    expect(view.defaultNewStatusId).toBe(stored.defaultNewStatusId);
    expect(view.statuses).toEqual(stored.statuses);
    expect(view.statuses).toHaveLength(7);
    expect(Object.keys(view).sort()).toEqual(['defaultNewStatusId', 'productId', 'statuses']);
  });

  it('finds the product by any spelling of its id', async () => {
    expect(expectOk(await get.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT.toUpperCase() })).productId).toBe(PRODUCT);
  });

  it.each<[string, ProductRole]>([['an AGENT', 'AGENT'], ['a SUPERVISOR', 'SUPERVISOR'], ['a PRODUCT_ADMIN', 'PRODUCT_ADMIN']])('answers the catalog to %s of the product (ADR-0038)', async (_, role) => {
    expect(expectOk(await get.execute({ actor: agentWith([PRODUCT, role]), productId: PRODUCT })).statuses).toHaveLength(7);
  });

  it.each<[string, ActorRef]>([
    ['a PRODUCT_ADMIN of another product', agentWith([OTHER, 'PRODUCT_ADMIN'])],
    ['a platform admin without a membership', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] }],
    ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-00000000ad02', scopes: ['tickets:read'] }],
  ])('refuses %s before the store is asked', async (_, actor) => {
    const asked = vi.spyOn(catalogs, 'findByProduct');
    expectErr(await get.execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError);
    expect(asked).not.toHaveBeenCalled();
  });

  it('answers "not found" for a product without a catalog and for a value that is not an id, without asking the store or repeating it', async () => {
    const admin = agentWith([PRODUCT, 'PRODUCT_ADMIN'], [OTHER, 'PRODUCT_ADMIN']);
    expect(expectErr(await get.execute({ actor: admin, productId: OTHER }), ProductNotFoundError).message).not.toContain(OTHER); // ADR-0095 §9: no error repeats a value of the request
    const asked = vi.spyOn(catalogs, 'findByProduct');
    const garbage = agentWith(['ada@example.test', 'PRODUCT_ADMIN']);
    expect(expectErr(await get.execute({ actor: garbage, productId: 'ada@example.test' }), ProductNotFoundError).message).not.toContain('ada@example.test');
    expect(asked).not.toHaveBeenCalled();
  });
});
