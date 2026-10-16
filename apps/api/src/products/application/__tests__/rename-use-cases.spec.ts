import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidProductDataError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { InvalidTeamDataError, TeamNotFoundError } from '../../domain/team.errors.js';
import { Team } from '../../domain/team.js';
import { ProductRenamePolicy } from '../product-rename.policy.js';
import { RenameProduct } from '../rename-product.js';
import { RenameTeam } from '../rename-team.js';
import { TeamAdministrationPolicy } from '../team-administration.policy.js';

const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const PRODUCT_ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';

describe('renaming a product and a team', () => {
  let products: InMemoryProductRepository;
  let teams: InMemoryTeamRepository;
  let contexts: DomainContextFactory;
  let renameProduct: RenameProduct;
  let renameTeam: RenameTeam;
  let productId: string;
  let teamId: string;
  const tenantAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
  const roleIn = (id: string, role: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN'): ActorRef => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: PRODUCT_ADMIN_ID, tenantAdmin: false, memberships: [{ productId: id, role }], teamIds: [],
  });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const uow = new InMemoryUnitOfWork();
    renameProduct = new RenameProduct(products, new ProductRenamePolicy(), uow, contexts);
    renameTeam = new RenameTeam(teams, new TeamAdministrationPolicy(), uow, contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: tenantAdmin })));
    expectOk(await products.save(product));
    productId = product.id;
    const team = expectOk(Team.create({ productId, name: 'Soporte', level: 2 }, contexts.create({ actor: tenantAdmin })));
    expectOk(await teams.save(team));
    teamId = team.id;
    products.outbox.length = 0;
    teams.outbox.length = 0;
  });

  describe('RenameProduct', () => {
    it.each([
      ['the tenant admin, without a membership', () => tenantAdmin, ADMIN_ID],
      ['the PRODUCT_ADMIN of the product', () => roleIn(productId, 'PRODUCT_ADMIN'), PRODUCT_ADMIN_ID],
    ])('lets %s rename it: only the name changes, audited with the id and the acting agent', async (_, actor, actorId) => {
      expectOk(await renameProduct.execute({ actor: actor(), productId, name: ' iBuilder Cloud ' }));
      expect((await products.findById(productId)).unwrap().toSnapshot()).toMatchObject({ name: 'iBuilder Cloud', prefix: 'IBU' });
      expect(products.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([['products.product-renamed', { productId }, { type: 'AGENT', id: actorId }]]);
    });

    it('finds the product by any spelling of its id', async () => {
      expectOk(await renameProduct.execute({ actor: roleIn(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), name: 'Cloud' }));
      expect((await products.findById(productId)).unwrap().name).toBe('Cloud');
    });

    it('writes nothing for the name it already has', async () => {
      const save = vi.spyOn(products, 'save');
      expectOk(await renameProduct.execute({ actor: tenantAdmin, productId, name: 'iBuilder' }));
      expect(save).not.toHaveBeenCalled();
      expect(products.outbox).toEqual([]);
    });

    it('refuses a blank name with INVALID_PRODUCT_DATA naming the field, and writes nothing', async () => {
      expect(expectErr(await renameProduct.execute({ actor: tenantAdmin, productId, name: '  ' }), InvalidProductDataError).field).toBe('name');
      expect((await products.findById(productId)).unwrap().name).toBe('iBuilder');
      expect(products.outbox).toEqual([]);
    });

    it('answers PRODUCT_NOT_FOUND for a product that does not exist or a value that is not an id, without asking the store for the latter', async () => {
      expectErr(await renameProduct.execute({ actor: tenantAdmin, productId: '00000000-0000-7000-8000-0000000000ee', name: 'X' }), ProductNotFoundError);
      const find = vi.spyOn(products, 'findById');
      const refused = expectErr(await renameProduct.execute({ actor: tenantAdmin, productId: 'iBuilder', name: 'X' }), ProductNotFoundError);
      expect(find).not.toHaveBeenCalled();
      expect(refused.message).not.toContain('iBuilder');
    });

    it.each([
      ['a SUPERVISOR of the product', () => roleIn(productId, 'SUPERVISOR')],
      ['an AGENT of the product', () => roleIn(productId, 'AGENT')],
      ['the PRODUCT_ADMIN of another product', () => roleIn(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
      ['a service', (): ActorRef => ({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId, apiKeyId: ADMIN_ID, scopes: ['tickets:create'] })],
    ])('refuses %s before anything is read or written', async (_, actor) => {
      const find = vi.spyOn(products, 'findById');
      expectErr(await renameProduct.execute({ actor: actor(), productId, name: 'Hijacked' }), ProductAdministrationNotAllowedError);
      expect(find).not.toHaveBeenCalled();
      expect(products.outbox).toEqual([]);
    });
  });

  describe('RenameTeam', () => {
    it('lets the PRODUCT_ADMIN of the team\'s product rename it, audited with ids only', async () => {
      expectOk(await renameTeam.execute({ actor: roleIn(productId, 'PRODUCT_ADMIN'), teamId: teamId.toUpperCase(), name: ' Soporte N2 ' }));
      expect((await teams.findById(teamId)).unwrap().toSnapshot()).toMatchObject({ name: 'Soporte N2', level: 2 });
      expect(teams.outbox.map((e) => [e.type, e.payload])).toEqual([['products.team-renamed', { teamId, productId }]]);
    });

    it('writes nothing for the name it already has', async () => {
      const save = vi.spyOn(teams, 'save');
      expectOk(await renameTeam.execute({ actor: roleIn(productId, 'PRODUCT_ADMIN'), teamId, name: 'Soporte' }));
      expect(save).not.toHaveBeenCalled();
    });

    it('refuses a name longer than the creation allows with INVALID_TEAM_DATA, and writes nothing', async () => {
      expect(expectErr(await renameTeam.execute({ actor: roleIn(productId, 'PRODUCT_ADMIN'), teamId, name: 'x'.repeat(101) }), InvalidTeamDataError).field).toBe('name');
      expect(teams.outbox).toEqual([]);
    });

    it('answers TEAM_NOT_FOUND for a team that does not exist or is not an id', async () => {
      for (const id of ['00000000-0000-7000-8000-0000000000ee', 'Soporte']) {
        expectErr(await renameTeam.execute({ actor: roleIn(productId, 'PRODUCT_ADMIN'), teamId: id, name: 'X' }), TeamNotFoundError);
      }
    });

    it.each([
      ['the tenant admin without a membership (it does not run the product, ADR-0017)', () => tenantAdmin],
      ['a SUPERVISOR of the product', () => roleIn(productId, 'SUPERVISOR')],
      ['the PRODUCT_ADMIN of another product', () => roleIn(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ])('refuses %s and writes nothing', async (_, actor) => {
      expectErr(await renameTeam.execute({ actor: actor(), teamId, name: 'Hijacked' }), ProductAdministrationNotAllowedError);
      expect((await teams.findById(teamId)).unwrap().toSnapshot().name).toBe('Soporte');
      expect(teams.outbox).toEqual([]);
    });
  });
});
