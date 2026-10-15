import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductReader } from '../../../../test/in-memory/in-memory-product.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductReadiness } from '../../application/product-readiness.js';
import { Product } from '../../domain/product.js';
import { Team } from '../../domain/team.js';
import { ProductsTriageDirectory } from '../ticketing-directories.js';

const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

/** The ticketing port `TriageDirectory` (ADR-0018), answered from the real aggregates over in-memory stores. */
describe('ProductsTriageDirectory', () => {
  let products: InMemoryProductRepository;
  let teams: InMemoryTeamRepository;
  let directory: ProductsTriageDirectory;

  const aProduct = async (name: string, prefix: string, active = true): Promise<string> => {
    const created = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx()));
    const product = active ? created : Product.fromSnapshot({ ...created.toSnapshot(), active: false }); // nothing deactivates a product yet
    expectOk(await products.save(product));
    return product.id;
  };
  const aTeam = async (productId: string, level: number): Promise<void> => {
    expectOk(await teams.save(expectOk(Team.create({ productId, name: `Team ${level}`, level }, ctx()))));
  };

  beforeEach(() => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
    directory = new ProductsTriageDirectory(new InMemoryProductReader(products), new ProductReadiness(products, teams));
  });

  it('lists the products that take tickets: an inactive one and one without a help desk are left out', async () => {
    const ibu = await aProduct('iBuilder', 'IBU');
    await aTeam(ibu, 1);
    await aTeam(await aProduct('Dormant', 'DOR', false), 1);
    await aTeam(await aProduct('No desk', 'NOD'), 2);
    expect(await directory.productsForTriage()).toEqual([{ productId: ibu, name: 'iBuilder', prefix: 'IBU' }]);
  });
});
