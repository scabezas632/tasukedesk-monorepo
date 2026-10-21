import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_REPLY_SETTINGS } from '../../../shared/kernel/reply-settings.js';
import { InvalidReplySettingsError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ConfigureReplySettings, GetReplySettings } from '../reply-settings.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADA = '00000000-0000-7000-8000-00000000ad02';
const settings = { undoWindowSeconds: 20, senderName: 'PRODUCT_ONLY', signature: '{{team.name}} · {{product.name}}', customerLanguage: 'en' } as const;

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

describe('the reply settings of a product (ADR-0048 §8): ConfigureReplySettings and GetReplySettings', () => {
  let products: InMemoryProductRepository;
  let configure: ConfigureReplySettings;
  let get: GetReplySettings;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    configure = new ConfigureReplySettings(products, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    get = new GetReplySettings(products, new ProductReadPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('lets the PRODUCT_ADMIN configure them, recording the change and nothing of what they are', async () => {
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), ...settings, correlationId: 'corr-1' }));
    expect((await products.findById(productId)).unwrap().replySettings).toEqual({ ...settings, quoteMode: 'NONE' });
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.reply-settings-configured', { productId }, 'corr-1']]);
  });

  it('sets the quote mode when it is given, and keeps the current one when it is left out (ADR-0073 §3: an older client changes nothing of it)', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    expectOk(await configure.execute({ actor: admin, productId, ...settings, quoteMode: 'LAST_CUSTOMER_MESSAGE' }));
    expect((await products.findById(productId)).unwrap().replySettings.quoteMode).toBe('LAST_CUSTOMER_MESSAGE');

    expectOk(await configure.execute({ actor: admin, productId, ...settings, undoWindowSeconds: 5 }));
    expect((await products.findById(productId)).unwrap().replySettings).toEqual({ ...settings, undoWindowSeconds: 5, quoteMode: 'LAST_CUSTOMER_MESSAGE' });
  });

  it('refuses an unknown quote mode naming the field', async () => {
    const refused = expectErr(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, ...settings, quoteMode: 'EVERYTHING' as never }), InvalidReplySettingsError);
    expect(refused.field).toBe('quoteMode');
    expect(products.outbox).toEqual([]);
  });

  it.each<[string, (productId: string) => ActorRef]>([
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['the PRODUCT_ADMIN of another product', () => member(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ['a tenant admin without a role', () => member(OTHER_PRODUCT, null, true)],
  ])('refuses %s, writing nothing', async (_, actorFor) => {
    expectErr(await configure.execute({ actor: actorFor(productId), productId, ...settings }), ProductAdministrationNotAllowedError);
    expect(products.outbox).toEqual([]);
  });

  it('refuses invalid settings naming the field, and an unknown product', async () => {
    expect(expectErr(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, ...settings, undoWindowSeconds: 90 }), InvalidReplySettingsError).field).toBe('undoWindowSeconds');
    expectErr(await configure.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, ...settings }), ProductNotFoundError);
    expect(products.outbox).toEqual([]);
  });

  it.each<[string, ProductRole]>([
    ['an AGENT', 'AGENT'],
    ['a SUPERVISOR', 'SUPERVISOR'],
    ['the PRODUCT_ADMIN', 'PRODUCT_ADMIN'],
  ])('lets %s of the product read them (the defaults until configured)', async (_, role) => {
    expect(expectOk(await get.execute({ actor: member(productId, role), productId }))).toEqual(DEFAULT_REPLY_SETTINGS);
  });

  it('tells an agent of another product it may not read them, and a member that the product does not exist when it does not', async () => {
    expectErr(await get.execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: member(GHOST, 'AGENT'), productId: GHOST }), ProductNotFoundError);
  });
});
