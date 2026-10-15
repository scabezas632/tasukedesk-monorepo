import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../../domain/product.js';
import { Team } from '../../domain/team.js';
import { ProductReadiness } from '../product-readiness.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

describe('ProductReadiness (ADR-0020, ADR-0025: a product takes tickets once it has its level-1 team)', () => {
  let products: InMemoryProductRepository;
  let teams: InMemoryTeamRepository;
  let readiness: ProductReadiness;
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeEach(() => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
    readiness = new ProductReadiness(products, teams);
  });
  const aProduct = async (active = true): Promise<string> => {
    const created = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    expectOk(await products.save(active ? created : Product.fromSnapshot({ ...created.toSnapshot(), active: false })));
    return created.id;
  };
  const aTeam = async (productId: string, level: number): Promise<string> => {
    const team = expectOk(Team.create({ productId, name: `Team ${level}`, level }, ctx));
    expectOk(await teams.save(team));
    return team.id;
  };

  it('is false for a product that does not exist', async () => {
    expect(await readiness.canOpenTickets('00000000-0000-7000-8000-0000000000ee')).toBe(false);
  });

  it('is false while the product has no team, or only specialist teams', async () => {
    const productId = await aProduct();
    expect(await readiness.canOpenTickets(productId)).toBe(false);
    await aTeam(productId, 2);
    expect(await readiness.canOpenTickets(productId)).toBe(false);
  });

  it('is true once the product has its level-1 team, and that team is the help desk to resolve', async () => {
    const productId = await aProduct();
    await aTeam(productId, 2);
    const helpDesk = await aTeam(productId, 1);
    expect(await readiness.canOpenTickets(productId)).toBe(true);
    expect((await readiness.helpDeskTeamId(productId)).unwrap()).toBe(helpDesk);
  });

  it('is false for an inactive product even with a help desk, and a help desk of ANOTHER product does not count', async () => {
    const inactive = await aProduct(false);
    await aTeam(inactive, 1);
    expect(await readiness.canOpenTickets(inactive)).toBe(false);
    const other = expectOk(Product.create({ name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }, ctx));
    expectOk(await products.save(other));
    expect(await readiness.canOpenTickets(other.id)).toBe(false);
  });

  it('has no help desk to resolve for a product without one', async () => {
    expect((await readiness.helpDeskTeamId(await aProduct())).isNone()).toBe(true);
  });

  // `canOpenTickets` and `helpDeskTeamId` must never disagree: a ticket's ownerTeamId comes from the second.
  it('has no help desk to resolve for an inactive product, even though its level-1 team still exists', async () => {
    const inactive = await aProduct(false);
    await aTeam(inactive, 1);
    expect((await readiness.helpDeskTeamId(inactive)).isNone()).toBe(true);
  });

  it('has no help desk to resolve for a product that does not exist, even if a stray team points at it', async () => {
    const ghost = '00000000-0000-7000-8000-0000000000ee';
    await aTeam(ghost, 1);
    expect((await readiness.helpDeskTeamId(ghost)).isNone()).toBe(true);
  });
});
