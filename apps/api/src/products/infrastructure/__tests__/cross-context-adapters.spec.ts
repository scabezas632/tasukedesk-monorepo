import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductReader } from '../../../../test/in-memory/in-memory-product.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../../domain/product.js';
import { Team } from '../../domain/team.js';
import { CustomerIdentityDirectory } from '../customer-identity.directory.js';
import { ProductExistenceDirectory } from '../product-existence.directory.js';
import { TeamMembershipDirectory } from '../team-membership.directory.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const ADA = '00000000-0000-7000-8000-00000000a001';
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('what the products context offers the rest of the system', () => {
  let products: InMemoryProductRepository;
  let teams: InMemoryTeamRepository;
  beforeEach(() => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
  });

  describe('TeamMembershipDirectory (identity builds the ActorRef.teamIds with it)', () => {
    it('answers the ids of the teams the agent belongs to, and none for an agent in no team', async () => {
      const aTeam = (level: number): Team => expectOk(Team.create({ productId: '00000000-0000-7000-8000-0000000000aa', name: `T${level}`, level }, ctx));
      const [helpDesk, onboarding] = [aTeam(1), aTeam(2)];
      for (const team of [helpDesk, onboarding]) {
        expectOk(team.addMember(ADA, ctx));
        expectOk(await teams.save(team));
      }
      const directory = new TeamMembershipDirectory(teams);
      expect([...(await directory.teamIdsOf(ADA))].sort()).toEqual([helpDesk.id, onboarding.id].sort());
      expect(await directory.teamIdsOf('00000000-0000-7000-8000-00000000a002')).toEqual([]);
    });

    it('finds the same teams whatever the case of the agent id (UUID text is case insensitive)', async () => {
      const team = expectOk(Team.create({ productId: '00000000-0000-7000-8000-0000000000aa', name: 'Help desk', level: 1 }, ctx));
      expectOk(team.addMember(ADA, ctx));
      expectOk(await teams.save(team));
      expect(await new TeamMembershipDirectory(teams).teamIdsOf(ADA.toUpperCase())).toEqual([team.id]);
    });

    it('answers no teams, and never asks the store, for a value that is not an id (the Mongo repository would throw on it)', async () => {
      teams.findIdsByMember = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await new TeamMembershipDirectory(teams).teamIdsOf('not-a-uuid')).toEqual([]);
    });
  });

  describe('ProductExistenceDirectory (identity validates the product of an API key with it)', () => {
    it('answers whether the product exists', async () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU' }, ctx));
      expectOk(await products.save(product));
      const directory = new ProductExistenceDirectory(products);
      expect(await directory.exists(product.id)).toBe(true);
      expect(await directory.exists('00000000-0000-7000-8000-0000000000ee')).toBe(false);
    });

    it('finds the product whatever the case of its id: a valid id is not "missing" because of how it is spelled', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab'; // letters, so that the upper case spelling differs
      expectOk(await products.save(Product.fromSnapshot({ id, version: 0, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null })));
      const directory = new ProductExistenceDirectory(products);
      expect(await directory.exists(id)).toBe(true);
      expect(await directory.exists(id.toUpperCase())).toBe(true);
    });

    it('answers false, and never asks the store, for a value that is not an id (the Mongo repository would throw on it)', async () => {
      products.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect(await new ProductExistenceDirectory(products).exists('not-a-uuid')).toBe(false);
    });
  });

  // The widget names its product with `product-key`. Widget keys belong to the intake sources of a later slice; until then the
  // key IS the id of the product (an id is not a secret: it opens nothing without a token signed by that product's keys).
  describe('CustomerIdentityDirectory (contacts verifies a customer token with it)', () => {
    const requestTenant = { stamp: () => TEST_TENANT_ID };
    const identity = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: ['https://app.acme.example.com'] };

    it('answers the product and how it verifies its customers, for the key of a configured product', async () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU' }, ctx));
      expectOk(product.configureCustomerIdentity(identity, ctx));
      expectOk(await products.save(product));
      const found = (await new CustomerIdentityDirectory(products, new InMemoryProductReader(products), requestTenant).findByProductKey(product.id)).unwrap();
      expect(found).toEqual({ productId: product.id, config: { productId: product.id, ...identity } });
    });

    it('answers the product with no configuration for one that never configured its customer identity: no token can be valid for it', async () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU' }, ctx));
      expectOk(await products.save(product));
      expect((await new CustomerIdentityDirectory(products, new InMemoryProductReader(products), requestTenant).findByProductKey(product.id)).unwrap()).toEqual({ productId: product.id, config: null });
    });

    it('finds the product whatever the letter case of its key, and answers the canonical id', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await products.save(Product.fromSnapshot({ id, version: 0, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null })));
      expect((await new CustomerIdentityDirectory(products, new InMemoryProductReader(products), requestTenant).findByProductKey(id.toUpperCase())).unwrap().productId).toBe(id);
    });

    // An inactive product takes no tickets (ADR-0020); its customers must not be authenticated either, or the guard
    // would keep creating and updating contacts on behalf of a product that was switched off.
    it('answers None for an inactive product, whatever its configuration: it identifies no customer', async () => {
      const id = '00000000-0000-7000-8000-0000000000ac';
      expectOk(await products.save(Product.fromSnapshot({ id, version: 0, name: 'iBuilder', prefix: 'IBU', active: false, customerIdentity: { ...identity } })));
      expect((await new CustomerIdentityDirectory(products, new InMemoryProductReader(products), requestTenant).findByProductKey(id)).isNone()).toBe(true);
    });

    // ADR-0044: the preflight of the customer routes asks whether any active product allows the page's origin; what it is told is normalized first.
    it('says whether an active product allows an origin, in any spelling of it, and never for something that is not an origin', async () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU' }, ctx));
      expectOk(product.configureCustomerIdentity(identity, ctx));
      expectOk(await products.save(product));
      const directory = new CustomerIdentityDirectory(products, new InMemoryProductReader(products), requestTenant);
      expect(await directory.isOriginAllowedByAnyProduct('https://APP.acme.example.com')).toBe(true);
      expect(await directory.isOriginAllowedByAnyProduct('https://other.example.com')).toBe(false);
      expect(await directory.isOriginAllowedByAnyProduct('null')).toBe(false);
    });

    // ADR-0030 §3: a customer request is resolved to its tenant from its product key, before any store is asked; the CORS middleware asks
    // this before any guard ran. Single mode stamps the default tenant; the global directory takes over in hosted mode.
    it('stamps the tenant of the request before it reads the product of a key', async () => {
      const calls: string[] = [];
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU' }, ctx));
      expectOk(await products.save(product));
      const read = products.findById.bind(products);
      products.findById = (id) => {
        calls.push('read');
        return read(id);
      };
      const directory = new CustomerIdentityDirectory(products, new InMemoryProductReader(products), { stamp: () => (calls.push('stamp'), TEST_TENANT_ID) });
      expect((await directory.findByProductKey(product.id)).isSome()).toBe(true);
      expect(calls).toEqual(['stamp', 'read']);
    });

    it('answers None for a product that does not exist and, without asking the store, for a key that is not an id', async () => {
      const directory = new CustomerIdentityDirectory(products, new InMemoryProductReader(products), requestTenant);
      expect((await directory.findByProductKey('00000000-0000-7000-8000-0000000000ee')).isNone()).toBe(true);
      products.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory.findByProductKey('not-a-uuid')).isNone()).toBe(true);
    });
  });
});
