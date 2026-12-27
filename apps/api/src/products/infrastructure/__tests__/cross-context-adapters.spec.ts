import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductGroupRepository } from '../../../../test/in-memory/in-memory-product-group.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../../domain/product.js';
import { ProductGroup } from '../../domain/product-group.js';
import { Team } from '../../domain/team.js';
import { CustomerIdentityDirectory } from '../customer-identity.directory.js';
import { ProductExistenceDirectory } from '../product-existence.directory.js';
import { TeamMembershipDirectory } from '../team-membership.directory.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { TenantDirectoryReader } from '../../../shared/infrastructure/directory/global-directory.js';
import { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';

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
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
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
    /** The preflight's question to the global directory (ADR-0044): here, one origin is allowed; the adapter normalizes what it asks. */
    const asked: string[] = [];
    const origins = { anyActiveProductAllows: (origin: string): Promise<boolean> => (asked.push(origin), Promise.resolve(origin === 'https://app.acme.example.com')) };
    /** The directory knows every product (in the test tenant); the tests of an unknown key replace it. */
    const requestTenant = { stampFromProduct: (): Promise<Option<TenantId>> => Promise.resolve(Some(TEST_TENANT_ID)) };
    /** The product tests never reach a group: a group read there is a bug. */
    const noGroups = {
      groups: { findById: () => Promise.reject(new Error('no group read expected')) },
      origins: { anyGroupAllows: () => Promise.reject(new Error('no group origin read expected')) },
      tenants: { stampFromGroup: () => Promise.reject(new Error('no group tenant expected')) },
    };
    const identity = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: ['https://app.acme.example.com'] };

    it('answers the product and how it verifies its customers, for the key of a configured product', async () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      expectOk(product.configureCustomerIdentity(identity, ctx));
      expectOk(await products.save(product));
      const found = (await new CustomerIdentityDirectory(products, origins, requestTenant, noGroups).findByProductKey(product.id)).unwrap();
      expect(found).toEqual({ tenantId: TEST_TENANT_ID, productId: product.id, config: { owner: { productId: product.id }, ...identity } });
    });

    it('answers the product with no configuration for one that never configured its customer identity: no token can be valid for it', async () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      expectOk(await products.save(product));
      expect((await new CustomerIdentityDirectory(products, origins, requestTenant, noGroups).findByProductKey(product.id)).unwrap()).toEqual({ tenantId: TEST_TENANT_ID, productId: product.id, config: null });
    });

    it('finds the product whatever the letter case of its key, and answers the canonical id', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await products.save(Product.fromSnapshot({ id, version: 0, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null })));
      expect((await new CustomerIdentityDirectory(products, origins, requestTenant, noGroups).findByProductKey(id.toUpperCase())).unwrap().productId).toBe(id);
    });

    // An inactive product takes no tickets (ADR-0020); its customers must not be authenticated either, or the guard
    // would keep creating and updating contacts on behalf of a product that was switched off.
    it('answers None for an inactive product, whatever its configuration: it identifies no customer', async () => {
      const id = '00000000-0000-7000-8000-0000000000ac';
      expectOk(await products.save(Product.fromSnapshot({ id, version: 0, name: 'iBuilder', prefix: 'IBU', active: false, customerIdentity: { ...identity } })));
      expect((await new CustomerIdentityDirectory(products, origins, requestTenant, noGroups).findByProductKey(id)).isNone()).toBe(true);
    });

    // ADR-0044: the preflight of the customer routes asks the global directory whether any active product allows the page's origin, normalized first.
    it('asks the directory whether an active product allows an origin, in its normalized form, and never for something that is not an origin', async () => {
      asked.length = 0;
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      expectOk(product.configureCustomerIdentity(identity, ctx));
      expectOk(await products.save(product));
      const directory = new CustomerIdentityDirectory(products, origins, requestTenant, noGroups);
      expect(await directory.isOriginAllowedByAnyProduct('https://APP.acme.example.com')).toBe(true);
      expect(await directory.isOriginAllowedByAnyProduct('https://other.example.com')).toBe(false);
      expect(await directory.isOriginAllowedByAnyProduct('null')).toBe(false);
      expect(asked).toEqual(['https://app.acme.example.com', 'https://other.example.com']);
    });

    // ADR-0030 §3: a customer request is resolved to its tenant from its product key, through the global directory, before any store is asked; the
    // CORS middleware asks this before any guard ran, and the guard puts the tenant it answers on the actor.
    it('resolves the tenant of the key through the directory before it reads the product, and answers it', async () => {
      const calls: string[] = [];
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      expectOk(await products.save(product));
      const read = products.findById.bind(products);
      products.findById = (id) => {
        calls.push('read');
        return read(id);
      };
      const resolver = { stampFromProduct: (key: string): Promise<Option<TenantId>> => (calls.push(`resolve ${key}`), Promise.resolve(Some(OTHER_TENANT_ID))) };
      const found = await new CustomerIdentityDirectory(products, origins, resolver, noGroups).findByProductKey(product.id.toUpperCase());
      expect(found.unwrap().tenantId).toBe(OTHER_TENANT_ID);
      expect(calls).toEqual([`resolve ${product.id}`, 'read']); // the canonical id, and the directory first
    });

    it('answers None, without asking the store, for a key the directory does not know', async () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      expectOk(await products.save(product));
      products.findById = () => Promise.reject(new Error('the store must not be asked'));
      const unknown = { stampFromProduct: (): Promise<Option<TenantId>> => Promise.resolve(None) };
      expect((await new CustomerIdentityDirectory(products, origins, unknown, noGroups).findByProductKey(product.id)).isNone()).toBe(true);
    });

    it('answers None for a product that does not exist and, without asking the store, for a key that is not an id', async () => {
      const directory = new CustomerIdentityDirectory(products, origins, requestTenant, noGroups);
      expect((await directory.findByProductKey('00000000-0000-7000-8000-0000000000ee')).isNone()).toBe(true);
      products.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory.findByProductKey('not-a-uuid')).isNone()).toBe(true);
    });
  });

  // ADR-0116 §2: the widget of a group names it with `group-key` (its id, like a product key); the group's own identity verifies the token, in the tenant the
  // global directory holds for the group. A group has no active flag: it is there or it is not.
  describe('CustomerIdentityDirectory for a product group (ADR-0116 §2)', () => {
    const identity = { issuer: 'https://auth.portal.example.com', jwksUri: 'https://auth.portal.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: ['https://portal.acme.example.com'] };
    const productOrigins = { anyActiveProductAllows: (): Promise<boolean> => Promise.resolve(false) };
    const productTenants = { stampFromProduct: (): Promise<Option<TenantId>> => Promise.reject(new Error('no product tenant expected')) };
    let groups: InMemoryProductGroupRepository;
    const calls: string[] = [];
    const directoryWith = (tenant: Option<TenantId> = Some(OTHER_TENANT_ID)) =>
      new CustomerIdentityDirectory(products, productOrigins, productTenants, {
        groups,
        origins: { anyGroupAllows: (origin: string) => (calls.push(`origin ${origin}`), Promise.resolve(origin === 'https://portal.acme.example.com')) },
        tenants: { stampFromGroup: (id: string) => (calls.push(`resolve ${id}`), Promise.resolve(tenant)) },
      });
    const aGroup = async (configured: boolean): Promise<ProductGroup> => {
      const group = expectOk(ProductGroup.create({ name: 'Portal' }, ctx));
      if (configured) expectOk(group.configureCustomerIdentity(identity, ctx));
      expectOk(await groups.save(group));
      return group;
    };
    beforeEach(() => {
      groups = new InMemoryProductGroupRepository();
      calls.length = 0;
    });

    it('answers the group and its identity, in the tenant the directory stamped first, for any spelling of its key', async () => {
      const group = await aGroup(true);
      const found = (await directoryWith().findByGroupKey(group.id.toUpperCase())).unwrap();
      expect(found).toEqual({ tenantId: OTHER_TENANT_ID, groupId: group.id, config: { owner: { groupId: group.id }, ...identity } });
      expect(calls).toEqual([`resolve ${group.id}`]);
    });

    it('answers the group with no configuration when it never configured its customer identity', async () => {
      const group = await aGroup(false);
      expect((await directoryWith().findByGroupKey(group.id)).unwrap()).toEqual({ tenantId: OTHER_TENANT_ID, groupId: group.id, config: null });
    });

    it('answers None, reading no group, for a key the directory does not know or that is not an id', async () => {
      const group = await aGroup(true);
      groups.findById = () => Promise.reject(new Error('the store must not be asked'));
      expect((await directoryWith(None).findByGroupKey(group.id)).isNone()).toBe(true);
      expect((await directoryWith().findByGroupKey('not-a-uuid')).isNone()).toBe(true);
      expect(calls).toEqual([`resolve ${group.id}`]);
    });

    it('answers None for a group the directory knows but the store does not hold', async () => {
      expect((await directoryWith().findByGroupKey('00000000-0000-7000-8000-0000000000ef')).isNone()).toBe(true);
    });

    // Like a product's, a group's customers are not authenticated while its organization is suspended: the real resolver stamps nothing and nothing is read.
    // The same wiring with an active organization reads both and answers them, so the reads counted below are the ones a suspension prevents.
    it.each([
      ['SUSPENDED', 'reads and answers neither its group nor its product', false],
      ['ACTIVE', 'reads and answers its group and its product', true],
    ] as const)('for an organization that is %s, %s', async (status, _, answers) => {
      const ownGroups = new InMemoryProductGroupRepository();
      const ownProducts = new InMemoryProductRepository();
      const group = expectOk(ProductGroup.create({ name: 'Portal' }, ctx));
      expectOk(group.configureCustomerIdentity(identity, ctx));
      expectOk(await ownGroups.save(group));
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      expectOk(product.configureCustomerIdentity({ ...identity, issuer: 'https://auth.acme.example.com' }, ctx));
      expectOk(await ownProducts.save(product));
      const reads: string[] = [];
      const readGroup = ownGroups.findById.bind(ownGroups);
      const readProduct = ownProducts.findById.bind(ownProducts);
      ownGroups.findById = (id) => (reads.push('group'), readGroup(id));
      ownProducts.findById = (id) => (reads.push('product'), readProduct(id));
      const directoryReader: TenantDirectoryReader = {
        tenantOfProduct: () => Promise.resolve(Some(OTHER_TENANT_ID)),
        tenantOfGroup: () => Promise.resolve(Some(OTHER_TENANT_ID)),
        tenantOfApiKey: () => Promise.resolve(None),
        tenantOfPersonalAccessToken: () => Promise.resolve(None),
        tenantOfMonitoringKey: () => Promise.resolve(None),
        statusOfTenant: () => Promise.resolve(Some(status)),
        tenantOfSessionToken: () => Promise.resolve(None),
        tenantOfSlug: () => Promise.resolve(None),
      };
      const tenants = new TenantContext();
      await tenants.open(async () => {
        const resolver = new TenantResolver(tenants, directoryReader);
        const directory = new CustomerIdentityDirectory(ownProducts, productOrigins, resolver, { groups: ownGroups, origins: { anyGroupAllows: () => Promise.resolve(false) }, tenants: resolver });
        expect((await directory.findByGroupKey(group.id)).isSome()).toBe(answers);
        expect((await directory.findByProductKey(product.id)).isSome()).toBe(answers);
      });
      expect(reads).toEqual(answers ? ['group', 'product'] : []);
    });

    it('asks the directory whether a group allows an origin, normalized, and never for something that is not an origin', async () => {
      const directory = directoryWith();
      expect(await directory.isOriginAllowedByAnyGroup('https://PORTAL.acme.example.com')).toBe(true);
      expect(await directory.isOriginAllowedByAnyGroup('null')).toBe(false);
      expect(calls).toEqual(['origin https://portal.acme.example.com']);
    });
  });
});
