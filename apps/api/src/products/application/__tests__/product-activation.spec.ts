import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { DeactivateProduct, ReactivateProduct } from '../product-activation.js';
import { ProductCreationPolicy } from '../product-creation.policy.js';

const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const PRODUCT_ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ee';

describe('deactivating and reactivating a product (ADR-0115 §4)', () => {
  let products: InMemoryProductRepository;
  let contexts: DomainContextFactory;
  let deactivate: DeactivateProduct;
  let reactivate: ReactivateProduct;
  let productId: string;
  const tenantAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
  const productAdmin = (): ActorRef => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: PRODUCT_ADMIN_ID, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [],
  });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const uow = new InMemoryUnitOfWork();
    deactivate = new DeactivateProduct(products, new ProductCreationPolicy(), uow, contexts);
    reactivate = new ReactivateProduct(products, new ProductCreationPolicy(), uow, contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: tenantAdmin })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  const activeOf = async (): Promise<boolean> => (await products.findById(productId)).unwrap().active;

  it('lets the tenant admin deactivate it and reactivate it, each audited with the product id and the acting agent', async () => {
    expectOk(await deactivate.execute({ actor: tenantAdmin, productId: productId.toUpperCase() }));
    expect(await activeOf()).toBe(false);
    expectOk(await reactivate.execute({ actor: tenantAdmin, productId }));
    expect(await activeOf()).toBe(true);
    expect(products.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([
      ['products.product-deactivated', { productId }, { type: 'AGENT', id: ADMIN_ID }],
      ['products.product-reactivated', { productId }, { type: 'AGENT', id: ADMIN_ID }],
    ]);
  });

  it('writes nothing when the product is already in that state', async () => {
    const save = vi.spyOn(products, 'save');
    expectOk(await reactivate.execute({ actor: tenantAdmin, productId }));
    expect(save).not.toHaveBeenCalled();
    expectOk(await deactivate.execute({ actor: tenantAdmin, productId }));
    save.mockClear();
    expectOk(await deactivate.execute({ actor: tenantAdmin, productId }));
    expect(save).not.toHaveBeenCalled();
    expect(products.outbox.map((e) => e.type)).toEqual(['products.product-deactivated']);
  });

  it.each([
    ['deactivate', () => deactivate],
    ['reactivate', () => reactivate],
  ])('refuses to %s for the PRODUCT_ADMIN of the product: only the tenant admin may, before the product is read', async (_, useCase) => {
    const error = expectErr(await useCase().execute({ actor: productAdmin(), productId }), ProductAdministrationNotAllowedError);
    expect(error.code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(await activeOf()).toBe(true);
    expect(products.outbox).toEqual([]);
  });

  it.each([
    ['deactivate', () => deactivate, UNKNOWN],
    ['reactivate', () => reactivate, UNKNOWN],
    ['deactivate', () => deactivate, 'not-an-id'],
  ])('answers PRODUCT_NOT_FOUND to %s a product that does not exist (%s)', async (_, useCase, id) => {
    expect(expectErr(await useCase().execute({ actor: tenantAdmin, productId: id }), ProductNotFoundError).code).toBe('PRODUCT_NOT_FOUND');
  });
});
