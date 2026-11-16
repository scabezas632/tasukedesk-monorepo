import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryStatusCatalogRepository } from '../../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { StatusCatalog } from '../../../../products/domain/status-catalog.js';
import { ProductsStatusDirectory } from '../../../../products/infrastructure/ticketing-directories.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ProductsStatusCategoryLookup } from '../products-status-category.lookup.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const GHOST = 'ffffffff-ffff-7fff-8fff-ffffffffffff';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('ProductsStatusCategoryLookup (ADR-0114 §1: the category of a status, from the products status directory)', () => {
  const setup = async () => {
    const catalogs = new InMemoryStatusCatalogRepository();
    const { catalog, ids } = StatusCatalog.seed(PRODUCT, ctx());
    expectOk(await catalogs.save(catalog));
    return { catalogs, ids, lookup: new ProductsStatusCategoryLookup(new ProductsStatusDirectory(catalogs)) };
  };

  it('answers the category of a status of the product, and None for an unknown status or product', async () => {
    const { ids, lookup } = await setup();
    expect((await lookup.categoryOf(PRODUCT, ids.SOLVED)).unwrap()).toBe('SOLVED');
    expect((await lookup.categoryOf(PRODUCT, ids.CLOSED)).unwrap()).toBe('CLOSED');
    expect((await lookup.categoryOf(PRODUCT, GHOST)).isNone()).toBe(true);
    expect((await lookup.categoryOf(GHOST, ids.SOLVED)).isNone()).toBe(true);
  });

  it('still answers the category of an archived status: a ticket may be in one', async () => {
    const { catalogs, lookup } = await setup();
    const stored = (await catalogs.findByProduct(PRODUCT)).unwrap();
    const extra = expectOk(stored.addStatus({ name: 'Extra', category: 'ON_HOLD' }, ctx()));
    expectOk(stored.archiveStatus(extra, ctx()));
    expectOk(await catalogs.save(stored));
    expect((await lookup.categoryOf(PRODUCT, extra)).unwrap()).toBe('ON_HOLD');
  });
});
