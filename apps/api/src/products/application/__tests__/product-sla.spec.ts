import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidSlaSettingsError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { ProductSlaSettings } from '../../domain/product-sla.js';
import { GetProductSla, UpdateProductSla } from '../product-sla.js';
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

describe('the SLA of a product (ADR-0058): UpdateProductSla and GetProductSla', () => {
  let products: InMemoryProductRepository;
  let update: UpdateProductSla;
  let get: GetProductSla;
  let productId: string;
  let seeded: ProductSlaSettings;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    update = new UpdateProductSla(products, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    get = new GetProductSla(products, new ProductReadPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    seeded = product.sla;
    products.outbox.length = 0;
  });
  const changed = (): ProductSlaSettings => ({ ...seeded, pauseOnHold: true, calendar: { ...seeded.calendar, holidays: ['2026-09-18'] } });

  it('lets the PRODUCT_ADMIN replace it, recording the change with the id only', async () => {
    expectOk(await update.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), settings: changed(), correlationId: 'corr-1' }));
    expect((await products.findById(productId)).unwrap().sla).toEqual(changed());
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.sla-configured', { productId }, 'corr-1']]);
  });

  it('lets the PRODUCT_ADMIN turn the first-response switch off alone (ADR-0135 §1), keeping the targets, and records the change with the id only', async () => {
    expect(seeded.measureFirstResponse).toBe(true); // on by default
    expectOk(await update.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, settings: { ...seeded, measureFirstResponse: false } }));
    const read = expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId }));
    expect(read).toEqual({ ...seeded, measureFirstResponse: false });
    expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.sla-configured', { productId }]]);
  });

  it('refuses the switch to anyone but the PRODUCT_ADMIN, changing nothing (ADR-0135 §1)', async () => {
    expectErr(await update.execute({ actor: member(productId, 'SUPERVISOR'), productId, settings: { ...seeded, measureFirstResponse: false } }), ProductAdministrationNotAllowedError);
    expect(expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId })).measureFirstResponse).toBe(true);
    expect(products.outbox).toEqual([]);
  });

  it('stores the SLA of a product created before ADR-0058, which read as off, once its PRODUCT_ADMIN sets it', async () => {
    const legacy = Product.fromSnapshot({ ...expectOk(Product.create({ name: 'Finance', prefix: 'FIN', timeZone: 'UTC' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } }))).toSnapshot(), sla: null });
    expectOk(await products.save(legacy));
    products.outbox.length = 0;
    expect(expectOk(await get.execute({ actor: member(legacy.id, 'AGENT'), productId: legacy.id })).enabled).toBe(false);

    expectOk(await update.execute({ actor: member(legacy.id, 'PRODUCT_ADMIN'), productId: legacy.id, settings: { ...seeded, enabled: true } }));
    expect((await products.findById(legacy.id)).unwrap().toSnapshot().sla).toEqual({ ...seeded, enabled: true });
    expect(products.outbox.map((e) => e.type)).toEqual(['products.sla-configured']);
  });

  it('writes nothing when the same settings are saved again', async () => {
    expectOk(await update.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, settings: seeded }));
    expect(products.outbox).toEqual([]);
    expect((await products.findById(productId)).unwrap().version).toBe(1);
  });

  it.each<[string, (productId: string) => ActorRef]>([
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['the PRODUCT_ADMIN of another product', () => member(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ['a tenant admin without a role in it', () => member(OTHER_PRODUCT, null, true)],
    ['a customer of the product', (id) => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: id, companyScope: false })],
  ])('refuses %s, writing nothing', async (_, actorFor) => {
    expectErr(await update.execute({ actor: actorFor(productId), productId, settings: changed() }), ProductAdministrationNotAllowedError);
    expect(products.outbox).toEqual([]);
  });

  it('refuses settings the product cannot keep, and an unknown product, writing nothing', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    const refused = expectErr(await update.execute({ actor: admin, productId, settings: { ...seeded, calendar: { ...seeded.calendar, timeZone: 'Nowhere/City' } } }), InvalidSlaSettingsError);
    expect([refused.field, refused.reason]).toEqual(['calendar', 'UNKNOWN_TIME_ZONE']);
    expectErr(await update.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, settings: seeded }), ProductNotFoundError);
    expectErr(await update.execute({ actor: member('not-an-id', 'PRODUCT_ADMIN'), productId: 'not-an-id', settings: seeded }), ProductNotFoundError);
    expect(products.outbox).toEqual([]);
  });

  it.each<[string, ActorRef | ((productId: string) => ActorRef)]>([
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['the PRODUCT_ADMIN', (id) => member(id, 'PRODUCT_ADMIN')],
    ['the tenant admin', member(OTHER_PRODUCT, null, true)],
  ])('lets %s read it (ADR-0038)', async (_, who) => {
    const actor = typeof who === 'function' ? who(productId) : who;
    expect(expectOk(await get.execute({ actor, productId }))).toEqual(seeded);
  });

  it('tells an agent of another product they may not read it, and a member that the product does not exist when it does not', async () => {
    expectErr(await get.execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: member(GHOST, 'AGENT'), productId: GHOST }), ProductNotFoundError);
  });
});
