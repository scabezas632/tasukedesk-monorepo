import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { CustomerIssuerTakenError, InvalidCustomerIdentityError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ConfigureCustomerIdentity } from '../configure-customer-identity.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const SERVICE: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: OTHER_PRODUCT, apiKeyId: ADMIN_ID, scopes: ['tickets:read'] };
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };
const adminOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' = 'PRODUCT_ADMIN'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
const identity = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' };

describe('ConfigureCustomerIdentity (ADR-0017, ADR-0023: the PRODUCT_ADMIN says how the product proves who its customers are)', () => {
  let products: InMemoryProductRepository;
  let configure: ConfigureCustomerIdentity;
  let productId: string;
  let admin: ActorRef;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const events = () => products.outbox.map((e) => e.type);

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    configure = new ConfigureCustomerIdentity(products, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    admin = adminOf(productId);
    products.outbox.length = 0;
  });

  it('configures the product, with an event stamped with the acting admin and the correlation that names no issuer and no URL', async () => {
    expectOk(await configure.execute({ actor: admin, productId, ...identity, algorithms: ['ES256'], correlationId: 'corr-1' }));
    expect((await products.findById(productId)).unwrap().toSnapshot().customerIdentity).toEqual({ ...identity, publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] });
    expect(products.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['products.customer-identity-configured', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { productId }],
    ]);
  });

  // ADR-0023 "clave pública configurada" (ADR-0044): the keys travel from the command to the product, instead of a URL.
  it('configures public keys instead of a key set URL', async () => {
    const key = { kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: Buffer.alloc(32, 5).toString('base64url') };
    expectOk(await configure.execute({ actor: admin, productId, issuer: identity.issuer, publicKeys: [key] }));
    expect((await products.findById(productId)).unwrap().toSnapshot().customerIdentity).toMatchObject({ jwksUri: null, publicKeys: [key] });
  });

  it('configures the origins the widget may be used from (ADR-0044)', async () => {
    expectOk(await configure.execute({ actor: admin, productId, ...identity, allowedOrigins: ['https://app.acme.example.com'] }));
    expect((await products.findById(productId)).unwrap().customerIdentity?.allowedOrigins).toEqual(['https://app.acme.example.com']);
  });

  it('is idempotent: the same configuration saves nothing and records nothing', async () => {
    expectOk(await configure.execute({ actor: admin, productId, ...identity }));
    products.outbox.length = 0;
    expectOk(await configure.execute({ actor: admin, productId, ...identity }));
    expect(events()).toEqual([]);
    expect((await products.findById(productId)).unwrap().toSnapshot().version).toBe(2); // not saved a third time
  });

  it('rejects an unusable configuration, writing nothing and echoing nothing of it', async () => {
    const error = expectErr(await configure.execute({ actor: admin, productId, issuer: identity.issuer, jwksUri: 'https://user:hunter2@10.0.0.5/jwks.json' }), InvalidCustomerIdentityError);
    expect(error.field).toBe('jwksUri');
    expect(error.message).not.toMatch(/hunter2|10\.0\.0\.5/);
    expect(events()).toEqual([]);
  });

  it('refuses an issuer another product already uses: a token of one product must never open tickets of another', async () => {
    const other = expectOk(Product.create({ name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }, contexts.create({ actor: SYSTEM })));
    expectOk(await products.save(other));
    expectOk(await configure.execute({ actor: adminOf(other.id), productId: other.id, ...identity }));
    products.outbox.length = 0;
    expectErr(await configure.execute({ actor: admin, productId, ...identity }), CustomerIssuerTakenError);
    expect(events()).toEqual([]);
    expect((await products.findById(productId)).unwrap().toSnapshot().customerIdentity).toBeNull();
  });

  it('answers "no such product" to the admin of a product that does not exist, and accepts the id in any letter case', async () => {
    expectErr(await configure.execute({ actor: adminOf(GHOST), productId: GHOST, ...identity }), ProductNotFoundError);
    expectErr(await configure.execute({ actor: adminOf('not-a-uuid'), productId: 'not-a-uuid', ...identity }), ProductNotFoundError);
    const lettered = '00000000-0000-7000-8000-0000000000ab';
    expectOk(await products.save(Product.fromSnapshot({ id: lettered, version: 0, name: 'Lettered', prefix: 'LET', active: true, customerIdentity: null })));
    expectOk(await configure.execute({ actor: adminOf(lettered), productId: lettered.toUpperCase(), ...identity }));
  });

  it('hands a concurrency conflict back instead of overwriting the other admin', async () => {
    vi.spyOn(products, 'save').mockResolvedValue(Err(new ConcurrencyError('Product', productId)));
    expectErr(await configure.execute({ actor: admin, productId, ...identity }), ConcurrencyError);
  });

  // ADR-0017: only the PRODUCT_ADMIN of THAT product. The policy answers before anything is read, so a stranger learns
  // nothing about which products exist (golden rules 3 and 9).
  it.each([
    ['a SUPERVISOR of the product', () => adminOf(productId, 'SUPERVISOR')],
    ['a PRODUCT_ADMIN of another product', () => adminOf(OTHER_PRODUCT)],
    ['a platform admin without a membership', () => PLATFORM_ADMIN],
    ['a service', () => SERVICE],
    ['the system', () => SYSTEM],
  ])('rejects %s, writing nothing', async (_, actorFor) => {
    expectErr(await configure.execute({ actor: actorFor(), productId, ...identity }), ProductAdministrationNotAllowedError);
    expectErr(await configure.execute({ actor: actorFor(), productId: GHOST, ...identity }), ProductAdministrationNotAllowedError);
    expect(events()).toEqual([]);
  });
});
