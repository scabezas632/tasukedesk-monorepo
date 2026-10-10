import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { ProductReader } from '../../../application/ports/product.reader.js';
import { Product } from '../../../domain/product.js';
import type { ProductRepository } from '../../../domain/product.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface ProductReaderWorld {
  readonly reader: ProductReader;
  readonly repository: ProductRepository;
  reset(): Promise<void>;
}

/** What follows the host in the URL of a key set: a query string can carry a secret, so it must never be read back. */
export const SECRET_QUERY = 'api_key=jwks-canary-123';

/** The suite both the in-memory and the Mongo product reader must pass (tdd-workflow, contract tests). */
export function productReaderContract(make: () => Promise<ProductReaderWorld>): void {
  let world: ProductReaderWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  /** Stores a product; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (name: string, prefix: string, identity?: Parameters<Product['configureCustomerIdentity']>[0]): Promise<string> => {
    const product = expectOk(Product.create({ name, prefix }, ctx));
    if (identity !== undefined) expectOk(product.configureCustomerIdentity(identity, ctx));
    expectOk(await world.repository.save(product));
    return product.id;
  };
  const idsOf = async (criteria: { productIds?: readonly string[]; after?: string; limit: number }): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  describe('ProductReader contract', () => {
    it('lists the products newest first, a page at a time, each one once', async () => {
      const [a, b, c, d, e] = [await seed('A', 'AAA'), await seed('B', 'BBB'), await seed('C', 'CCC'), await seed('D', 'DDD'), await seed('E', 'EEE')];
      expect(await idsOf({ limit: 2 })).toEqual([e, d]);
      expect(await idsOf({ limit: 2, after: d })).toEqual([c, b]);
      expect(await idsOf({ limit: 2, after: b })).toEqual([a]);
      expect(await idsOf({ limit: 10 })).toEqual([e, d, c, b, a]);
      expect(await idsOf({ limit: 10, after: a })).toEqual([]);
    });

    it('answers the same page whatever is created between two pages: the order is the id, which no write changes', async () => {
      const [a, b, c] = [await seed('A', 'AAA'), await seed('B', 'BBB'), await seed('C', 'CCC')];
      const first = await idsOf({ limit: 1 });
      await seed('Newer', 'NEW');
      expect(first).toEqual([c]);
      expect(await idsOf({ limit: 5, after: c })).toEqual([b, a]);
    });

    it('narrows to the products it is told to, and never widens the list; an empty set of products is an empty list', async () => {
      const [a, b, c] = [await seed('A', 'AAA'), await seed('B', 'BBB'), await seed('C', 'CCC')];
      expect(await idsOf({ productIds: [a, c], limit: 10 })).toEqual([c, a]);
      expect(await idsOf({ productIds: [a, c], limit: 1, after: c })).toEqual([a]);
      expect(await idsOf({ productIds: [b, '00000000-0000-7000-8000-0000000000ee'], limit: 10 })).toEqual([b]);
      expect(await idsOf({ productIds: [], limit: 10 })).toEqual([]);
    });

    it('says what a product is, and how it verifies its customers without the URL of its keys', async () => {
      const plain = await seed('Plain', 'PLN');
      const configured = await seed('Billing', 'BIL', { issuer: 'https://login.billing.example', jwksUri: `https://keys.billing.example/.well-known/jwks.json?${SECRET_QUERY}`, algorithms: ['ES256', 'RS256'] });
      const rows = await world.reader.page({ limit: 10 });
      expect(rows).toEqual([
        {
          id: configured,
          name: 'Billing',
          prefix: 'BIL',
          active: true,
          customerIdentity: { issuer: 'https://login.billing.example', keySource: 'JWKS', jwksHost: 'keys.billing.example', publicKeyIds: [], algorithms: ['ES256', 'RS256'], allowedOrigins: [] },
        },
        { id: plain, name: 'Plain', prefix: 'PLN', active: true, customerIdentity: null },
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/jwks-canary|well-known|api_key/);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['active', 'customerIdentity', 'id', 'name', 'prefix']);
    });

    // ADR-0023, ADR-0044: a product that configured its keys is read by their ids; the keys themselves are public but stay in the configuration.
    it('says that a product verifies with the keys it configured, by their kid, with no host', async () => {
      const keyed = await seed('Keys', 'KEY', { issuer: 'https://login.keys.example', publicKeys: [{ kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: Buffer.alloc(32, 3).toString('base64url') }, { ...{ kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: Buffer.alloc(32, 3).toString('base64url') }, kid: 'ed-2' }] });
      const [row] = await world.reader.page({ productIds: [keyed], limit: 1 });
      expect(row?.customerIdentity).toEqual({ issuer: 'https://login.keys.example', keySource: 'PUBLIC_KEYS', jwksHost: '', publicKeyIds: ['ed-1', 'ed-2'], algorithms: ['RS256', 'ES256', 'EdDSA'], allowedOrigins: [] });
      expect(JSON.stringify(row)).not.toContain(Buffer.alloc(32, 3).toString('base64url'));
    });

    // ADR-0044: the preflight of a browser cannot name the product, so it asks whether ANY active product allows the origin.
    describe('anyActiveProductAllows (the preflight of the customer routes, ADR-0044)', () => {
      it('says whether an active product allows the origin, and tells the administrator the list', async () => {
        const allowing = await seed('Allowing', 'ALW', { issuer: 'https://login.allowing.example', jwksUri: 'https://keys.allowing.example/jwks.json', allowedOrigins: ['https://app.allowing.example'] });
        expect(await world.reader.anyActiveProductAllows('https://app.allowing.example')).toBe(true);
        expect(await world.reader.anyActiveProductAllows('https://other.example')).toBe(false);
        expect((await world.reader.page({ productIds: [allowing], limit: 1 }))[0]?.customerIdentity?.allowedOrigins).toEqual(['https://app.allowing.example']);
      });

      it('does not count an inactive product', async () => {
        const id = await seed('Off', 'OFF', { issuer: 'https://login.off.example', jwksUri: 'https://keys.off.example/jwks.json', allowedOrigins: ['https://app.off.example'] });
        const stored = (await world.repository.findById(id)).unwrap();
        expectOk(await world.repository.save(Product.fromSnapshot({ ...stored.toSnapshot(), active: false }))); // deactivation is not built yet: the stored state
        expect(await world.reader.anyActiveProductAllows('https://app.off.example')).toBe(false);
      });
    });

    it('answers nothing, instead of failing, for a product or a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed('A', 'AAA');
      expect(await idsOf({ productIds: ['ada@example.test'], limit: 5 })).toEqual([]);
      expect(await idsOf({ after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    describe('findById', () => {
      it('answers the row of the product, the same one the list shows', async () => {
        const id = await seed('Billing', 'BIL', { issuer: 'https://login.billing.example', jwksUri: `https://keys.billing.example/jwks?${SECRET_QUERY}` });
        const found = await world.reader.findById(id);
        expect(found.unwrap()).toEqual((await world.reader.page({ limit: 1 }))[0]);
      });

      it('answers None for a product that does not exist and for text that is not an id', async () => {
        await seed('Billing', 'BIL');
        expect((await world.reader.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
        expect((await world.reader.findById('ada@example.test')).isNone()).toBe(true);
        expect((await world.reader.findById('')).isNone()).toBe(true);
      });
    });

    describe('isolation between tenants (ADR-0030)', () => {
      it('lists and finds only the products of the tenant of the context: "all" means all in the tenant', async () => {
        const here = await seed('Here', 'HER');
        const there = await inTenant(OTHER_TENANT_ID, () => seed('There', 'THE'));
        expect(await idsOf({ limit: 10 })).toEqual([here]);
        expect(await idsOf({ productIds: [here, there], limit: 10 })).toEqual([here]);
        expect(await inTenant(OTHER_TENANT_ID, () => idsOf({ limit: 10 }))).toEqual([there]);
        expect((await world.reader.findById(there)).isNone()).toBe(true);
      });

      it('answers the preflight of a browser across tenants, before any tenant is known (until the global directory exists)', async () => {
        await inTenant(OTHER_TENANT_ID, () => seed('There', 'THE', { issuer: 'https://login.there.example', jwksUri: 'https://keys.there.example/jwks.json', allowedOrigins: ['https://app.there.example'] }));
        expect(await world.reader.anyActiveProductAllows('https://app.there.example')).toBe(true);
      });
    });
  });
}
