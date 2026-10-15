import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductReader } from '../../../../test/in-memory/in-memory-product.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { GetProduct } from '../get-product.js';
import { ListProducts } from '../list-products.js';
import { ProductReadPolicy } from '../product-read.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const agentWith = (...memberships: Array<[string, ProductRole]>): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  tenantAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds: [],
});

/**
 * Reading the products (ADR-0017): the platform admin knows which products exist (it creates them and grants their roles), a PRODUCT_ADMIN reads the products it runs, and
 * nobody else reads any. The docs do not say who reads the configuration of a product, so the narrowest rule that works applies: the one that may change it, plus the
 * administrator of the platform. The policy answers before the store is asked, so "not found" is no oracle for outsiders.
 */
describe('reading the products: ListProducts and GetProduct', () => {
  let repository: InMemoryProductRepository;
  let reader: InMemoryProductReader;
  let list: ListProducts;
  let get: GetProduct;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryProductRepository();
    reader = new InMemoryProductReader(repository);
    const policy = new ProductReadPolicy();
    list = new ListProducts(reader, policy);
    get = new GetProduct(reader, policy);
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const seed = async (name: string, prefix: string, identified = false): Promise<string> => {
    const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx));
    if (identified) expectOk(product.configureCustomerIdentity({ issuer: `https://auth.${prefix.toLowerCase()}.example.com`, jwksUri: 'https://keys.acme.example.com/jwks.json', algorithms: ['RS256'] }, ctx));
    expectOk(await repository.save(product));
    return product.id;
  };

  describe('who may', () => {
    it.each<[string, ActorRef]>([
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: '00000000-0000-7000-8000-0000000000aa', companyScope: false }],
      ['a service, whatever its scopes', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: '00000000-0000-7000-8000-0000000000aa', apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s, before the store is asked', async (_, actor) => {
      const id = await seed('Billing', 'BIL');
      const asked = [vi.spyOn(reader, 'page'), vi.spyOn(reader, 'findById')];
      expectErr(await list.execute({ actor }), ProductAdministrationNotAllowedError);
      expectErr(await get.execute({ actor, productId: id }), ProductAdministrationNotAllowedError);
      for (const spy of asked) expect(spy).not.toHaveBeenCalled();
    });

    it.each<[string, ProductRole]>([['an AGENT', 'AGENT'], ['a SUPERVISOR', 'SUPERVISOR']])('answers the product to %s of it, without how it verifies its customers (ADR-0038)', async (_, role) => {
      const id = await seed('Billing', 'BIL', true);
      const row = expectOk(await get.execute({ actor: agentWith([id, role]), productId: id }));
      expect(row).toEqual({ id, name: 'Billing', prefix: 'BIL', active: true, customerIdentity: null });
    });

    it('refuses an AGENT of another product, before the store is asked, whether the product exists or not', async () => {
      const [mine, other] = [await seed('Mine', 'MIN'), await seed('Other', 'OTH')];
      const asked = vi.spyOn(reader, 'findById');
      expect(expectErr(await get.execute({ actor: agentWith([mine, 'AGENT']), productId: other }), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
      expectErr(await get.execute({ actor: agentWith([mine, 'SUPERVISOR']), productId: '00000000-0000-7000-8000-0000000000ee' }), ProductAdministrationNotAllowedError);
      expect(asked).not.toHaveBeenCalled();
    });

    it('refuses the PRODUCT_ADMIN of another product, before the store is asked, whether the product exists or not', async () => {
      const [mine, other] = [await seed('Mine', 'MIN'), await seed('Other', 'OTH')];
      const asked = vi.spyOn(reader, 'findById');
      expectErr(await get.execute({ actor: agentWith([mine, 'PRODUCT_ADMIN']), productId: other }), ProductAdministrationNotAllowedError);
      expectErr(await get.execute({ actor: agentWith([mine, 'PRODUCT_ADMIN']), productId: '00000000-0000-7000-8000-0000000000ee' }), ProductAdministrationNotAllowedError);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  describe('ListProducts', () => {
    it('answers every product to the platform admin, newest first, a page at a time, with a cursor to the rest and none after the last page', async () => {
      const [a, b, c] = [await seed('A', 'AAA'), await seed('B', 'BBB'), await seed('C', 'CCC')];
      const first = expectOk(await list.execute({ actor: admin, limit: 2 }));
      expect(first.items.map((row) => row.id)).toEqual([c, b]);
      expect(first.nextCursor).toBe(encodeIdCursor(b));
      const second = expectOk(await list.execute({ actor: admin, limit: 2, ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }) }));
      expect(second.items.map((row) => row.id)).toEqual([a]);
      expect(second.nextCursor).toBeNull();
    });

    it('answers the products where an agent holds a role, whatever the role, and none of the others (ADR-0038)', async () => {
      const [a, b, c, d] = [await seed('A', 'AAA'), await seed('B', 'BBB'), await seed('C', 'CCC'), await seed('D', 'DDD')];
      const page = expectOk(await list.execute({ actor: agentWith([a, 'PRODUCT_ADMIN'], [b, 'SUPERVISOR'], [c, 'AGENT']) }));
      expect(page.items.map((row) => row.id)).toEqual([c, b, a]);
      expect(page.items.map((row) => row.id)).not.toContain(d);
    });

    it('tells how the product verifies its customers only for the products the agent administers (ADR-0038: the customer identity stays the administrators\')', async () => {
      const [a, b] = [await seed('A', 'AAA', true), await seed('B', 'BBB', true)];
      const page = expectOk(await list.execute({ actor: agentWith([a, 'AGENT'], [b, 'PRODUCT_ADMIN']) }));
      expect(page.items.map((row) => [row.id, row.customerIdentity === null ? null : row.customerIdentity.jwksHost])).toEqual([[b, 'keys.acme.example.com'], [a, null]]);
      const all = expectOk(await list.execute({ actor: admin })).items;
      expect(all.every((row) => row.customerIdentity !== null)).toBe(true); // the platform admin reads it, as before
    });

    it('answers an empty page, without asking the store, to an agent that holds no role (a platform admin\'s mark alone is not a role)', async () => {
      await seed('A', 'AAA');
      const asked = vi.spyOn(reader, 'page');
      expect(expectOk(await list.execute({ actor: agentWith() }))).toEqual({ items: [], nextCursor: null });
      expect(asked).not.toHaveBeenCalled();
    });

    it('tells what a product is: its name, prefix, whether it is active and how it verifies its customers, never the URL of its keys', async () => {
      const id = await seed('Billing', 'BIL');
      const [row] = expectOk(await list.execute({ actor: admin })).items;
      expect(row).toEqual({ id, name: 'Billing', prefix: 'BIL', active: true, customerIdentity: null });
    });

    it.each([
      ['a limit of zero', { limit: 0 }, 'limit'],
      ['a limit over 100', { limit: 101 }, 'limit'],
      ['a limit that is not a whole number', { limit: 1.5 }, 'limit'],
      ['a cursor the API did not make', { cursor: 'not-a-cursor' }, 'cursor'],
    ] as const)('refuses %s naming the field and never the value', async (_, query, field) => {
      const refused = expectErr(await list.execute({ actor: admin, ...query }), InvalidListQueryError);
      expect(refused.field).toBe(field);
      expect(refused.message).not.toContain('not-a-cursor');
    });
  });

  describe('GetProduct', () => {
    it('answers the product to a platform admin without a membership and to the PRODUCT_ADMIN of it, in any spelling of its id', async () => {
      const id = await seed('Billing', 'BIL');
      expect(expectOk(await get.execute({ actor: admin, productId: id })).id).toBe(id);
      expect(expectOk(await get.execute({ actor: agentWith([id, 'PRODUCT_ADMIN']), productId: id })).name).toBe('Billing');
      expect(expectOk(await get.execute({ actor: admin, productId: id.toUpperCase() })).id).toBe(id);
    });

    it('answers ProductNotFoundError to a platform admin for a product that does not exist or a value that is not an id, without asking the store about the latter', async () => {
      await seed('Billing', 'BIL');
      expectErr(await get.execute({ actor: admin, productId: '00000000-0000-7000-8000-0000000000ee' }), ProductNotFoundError);
      const asked = vi.spyOn(reader, 'findById');
      const refused = expectErr(await get.execute({ actor: admin, productId: 'ada@example.test' }), ProductNotFoundError);
      expect(refused.message).not.toContain('ada@example.test');
      expect(asked).not.toHaveBeenCalled();
    });
  });
});
