import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryIssuerDirectory } from '../../../../../test/in-memory/in-memory-issuer-directory.js';
import { InMemoryProductGroupRepository } from '../../../../../test/in-memory/in-memory-product-group.repository.js';
import { InMemoryProductRepository } from '../../../../../test/in-memory/in-memory-product.repository.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID, contextOfCurrentTenant, inTenant } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ProductGroup } from '../../../domain/product-group.js';
import { CustomerIssuerTakenError } from '../../../domain/product.errors.js';
import { Product } from '../../../domain/product.js';
import { describe, productRepositoryContract } from './product.repository.contract.js';

describe('InMemoryProductRepository', () => {
  productRepositoryContract(() => {
    const repository = new InMemoryProductRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });

  // The issuer directory is the only record of who holds an issuer (ADR-0030 §6, ADR-0116 §1): a product that goes frees its issuer.
  describe('customer issuers', () => {
    const ISSUER = 'https://auth.acme.example.com';
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const aProduct = (prefix: string, issuer: string = ISSUER): Product => {
      const product = expectOk(Product.create({ name: `Product ${prefix}`, prefix, timeZone: 'America/Santiago' }, ctx()));
      expectOk(product.configureCustomerIdentity({ issuer, jwksUri: `${issuer}/jwks.json` }, ctx()));
      return product;
    };

    it('keeps the issuer unique without a shared directory', async () => {
      const products = new InMemoryProductRepository();
      await inTenant(TEST_TENANT_ID, async () => {
        expectOk(await products.save(aProduct('ACM')));
        expectErr(await products.save(aProduct('BCM')), CustomerIssuerTakenError);
      });
    });

    it('removes a deleted product and frees its issuer for a product or a group', async () => {
      const issuers = new InMemoryIssuerDirectory();
      const products = new InMemoryProductRepository(issuers);
      const groups = new InMemoryProductGroupRepository(issuers);
      await inTenant(TEST_TENANT_ID, async () => {
        const product = aProduct('ACM');
        expectOk(await products.save(product));
        const loaded = (await products.findById(product.id)).unwrap();
        loaded.delete(ctx());
        expectOk(await products.save(loaded));
        expect((await products.findById(product.id)).isNone()).toBe(true);
        const group = expectOk(ProductGroup.create({ name: 'Suite' }, ctx()));
        expectOk(group.configureCustomerIdentity({ issuer: ISSUER, jwksUri: `${ISSUER}/jwks.json` }, ctx()));
        expectOk(await groups.save(group));
      });
    });
  });
});
