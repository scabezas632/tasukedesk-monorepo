import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ConfigureInternalRequests, GetInternalRequestSettings } from '../internal-request-settings.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADA = '00000000-0000-7000-8000-00000000ad02';

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

describe('whether a product receives internal requests (ADR-0110 §1): ConfigureInternalRequests and GetInternalRequestSettings', () => {
  let products: InMemoryProductRepository;
  let configure: ConfigureInternalRequests;
  let get: GetInternalRequestSettings;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    configure = new ConfigureInternalRequests(products, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    get = new GetInternalRequestSettings(products, new ProductReadPolicy());
    const product = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('lets the PRODUCT_ADMIN turn it on, by the id in any letter case, recording the change with its correlation', async () => {
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), receivesInternalRequests: true, correlationId: 'corr-1' }));
    expect((await products.findById(productId)).unwrap().receivesInternalRequests).toBe(true);
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.internal-requests-configured', { productId }, 'corr-1']]);
  });

  it('writes nothing when the value does not change', async () => {
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, receivesInternalRequests: false }));
    expect(products.outbox).toEqual([]);
    expect((await products.findById(productId)).unwrap().version).toBe(1);
  });

  it.each<[string, (productId: string) => ActorRef]>([
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['the PRODUCT_ADMIN of another product', () => member(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ['a tenant admin without a role', () => member(OTHER_PRODUCT, null, true)],
    ['a customer', (id) => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: id, companyScope: false })],
  ])('refuses %s, writing nothing', async (_, actorFor) => {
    expectErr(await configure.execute({ actor: actorFor(productId), productId, receivesInternalRequests: true }), ProductAdministrationNotAllowedError);
    expect(products.outbox).toEqual([]);
    expect((await products.findById(productId)).unwrap().receivesInternalRequests).toBe(false);
  });

  it('refuses an unknown product', async () => {
    expectErr(await configure.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, receivesInternalRequests: true }), ProductNotFoundError);
    expectErr(await configure.execute({ actor: member('not-an-id', 'PRODUCT_ADMIN'), productId: 'not-an-id', receivesInternalRequests: true }), ProductNotFoundError);
  });

  it.each<[string, ActorRef | ((productId: string) => ActorRef)]>([
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['the PRODUCT_ADMIN', (id) => member(id, 'PRODUCT_ADMIN')],
    ['the tenant admin', member(OTHER_PRODUCT, null, true)],
  ])('lets %s of the product read it: off until it is turned on', async (_, who) => {
    const actor = typeof who === 'function' ? who(productId) : who;
    expect(expectOk(await get.execute({ actor, productId }))).toEqual({ receivesInternalRequests: false });
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, receivesInternalRequests: true }));
    expect(expectOk(await get.execute({ actor, productId }))).toEqual({ receivesInternalRequests: true });
  });

  it('tells an agent of another product it may not read it, and a member that the product does not exist when it does not', async () => {
    expectErr(await get.execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: member(GHOST, 'AGENT'), productId: GHOST }), ProductNotFoundError);
  });
});
