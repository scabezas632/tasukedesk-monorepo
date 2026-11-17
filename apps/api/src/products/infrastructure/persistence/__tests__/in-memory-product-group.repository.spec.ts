import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryIssuerDirectory } from '../../../../../test/in-memory/in-memory-issuer-directory.js';
import { InMemoryProductGroupRepository } from '../../../../../test/in-memory/in-memory-product-group.repository.js';
import { InMemoryProductRepository } from '../../../../../test/in-memory/in-memory-product.repository.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant, inTenant } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { ProductGroup } from '../../../domain/product-group.js';
import { CustomerIssuerTakenError } from '../../../domain/product.errors.js';
import { Product } from '../../../domain/product.js';
import { describe, productGroupRepositoryContract } from './product-group.repository.contract.js';

describe('InMemoryProductGroupRepository', () => {
  productGroupRepositoryContract(() => {
    const repository = new InMemoryProductGroupRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });

  // The same rule the global directory enforces for the Mongo repositories (ADR-0116 §1): one issuer, one owner among products and groups of any tenant.
  describe('customer issuers shared with the products (ADR-0116 §1)', () => {
    const ISSUER = 'https://auth.suite.example.com';
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = (tenantId: TenantId = TEST_TENANT_ID) => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } }));
    const world = () => {
      const issuers = new InMemoryIssuerDirectory();
      return { groups: new InMemoryProductGroupRepository(issuers), products: new InMemoryProductRepository(issuers) };
    };
    const aGroup = (issuer: string | null = ISSUER, tenantId: TenantId = TEST_TENANT_ID): ProductGroup => {
      const group = expectOk(ProductGroup.create({ name: 'Suite' }, ctx(tenantId)));
      if (issuer !== null) expectOk(group.configureCustomerIdentity({ issuer, jwksUri: `${issuer}/jwks.json` }, ctx(tenantId)));
      return group;
    };
    const aProduct = (issuer: string, tenantId: TenantId = TEST_TENANT_ID): Product => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx(tenantId)));
      expectOk(product.configureCustomerIdentity({ issuer, jwksUri: `${issuer}/jwks.json` }, ctx(tenantId)));
      return product;
    };

    it('refuses an issuer another group holds, in this tenant or another, storing nothing', async () => {
      const { groups } = world();
      await inTenant(TEST_TENANT_ID, async () => {
        expectOk(await groups.save(aGroup()));
        const second = aGroup();
        expectErr(await groups.save(second), CustomerIssuerTakenError);
        expect((await groups.findById(second.id)).isNone()).toBe(true);
      });
      await inTenant(OTHER_TENANT_ID, async () => expectErr(await groups.save(aGroup(ISSUER, OTHER_TENANT_ID)), CustomerIssuerTakenError));
    });

    it('refuses a product an issuer a group holds, and a group an issuer a product holds', async () => {
      const { groups, products } = world();
      await inTenant(TEST_TENANT_ID, async () => expectOk(await groups.save(aGroup())));
      await inTenant(OTHER_TENANT_ID, async () => {
        expectErr(await products.save(aProduct(ISSUER, OTHER_TENANT_ID)), CustomerIssuerTakenError);
        expectOk(await products.save(aProduct('https://auth.product.example.com', OTHER_TENANT_ID)));
      });
      await inTenant(TEST_TENANT_ID, async () => expectErr(await groups.save(aGroup('https://auth.product.example.com')), CustomerIssuerTakenError));
    });

    it('frees the issuer of a group that stops using it or is deleted', async () => {
      const { groups, products } = world();
      await inTenant(TEST_TENANT_ID, async () => {
        const group = aGroup();
        expectOk(await groups.save(group));
        const loaded = (await groups.findById(group.id)).unwrap();
        expectOk(loaded.configureCustomerIdentity({ issuer: 'https://auth.next.example.com', jwksUri: 'https://auth.next.example.com/jwks.json' }, ctx()));
        expectOk(await groups.save(loaded));
        expectOk(await groups.save(aGroup())); // the first issuer is free again
        const next = (await groups.findById(group.id)).unwrap();
        next.delete(ctx());
        expectOk(await groups.save(next));
        expectOk(await products.save(aProduct('https://auth.next.example.com')));
      });
    });
  });
});
