import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../../../shared/kernel/escalation-notice-template.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidEscalationNoticeSettingsError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ConfigureEscalationNotice, GetEscalationNotice } from '../escalation-notice-settings.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADA = '00000000-0000-7000-8000-00000000ad02';
const settings = { enabled: true, template: 'Hola {{contact.firstName}}: {{ticket.number}} está en revisión' } as const;

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

describe('the escalation notice of a product (ADR-0053 §1-3): ConfigureEscalationNotice and GetEscalationNotice', () => {
  let products: InMemoryProductRepository;
  let configure: ConfigureEscalationNotice;
  let get: GetEscalationNotice;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    configure = new ConfigureEscalationNotice(products, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    get = new GetEscalationNotice(products, new ProductReadPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('lets the PRODUCT_ADMIN configure it, recording the change and nothing of the text', async () => {
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), ...settings, correlationId: 'corr-1' }));
    expect((await products.findById(productId)).unwrap().escalationNotice).toEqual(settings);
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.escalation-notice-configured', { productId }, 'corr-1']]);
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

  it('refuses a template with a field outside the allowed ones, turning it on without a template, and an unknown product', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    expect(expectErr(await configure.execute({ actor: admin, productId, enabled: false, template: '{{ticket.subject}}' }), InvalidEscalationNoticeSettingsError).reason).toBe('UNKNOWN_FIELD');
    expect(expectErr(await configure.execute({ actor: admin, productId, enabled: true, template: null }), InvalidEscalationNoticeSettingsError).reason).toBe('REQUIRED');
    expectErr(await configure.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, ...settings }), ProductNotFoundError);
    expect(products.outbox).toEqual([]);
  });

  it.each<[string, ProductRole]>([
    ['an AGENT', 'AGENT'],
    ['a SUPERVISOR', 'SUPERVISOR'],
    ['the PRODUCT_ADMIN', 'PRODUCT_ADMIN'],
  ])('lets %s of the product read it: off until configured, with the suggested text in the language of the customer', async (_, role) => {
    expect(expectOk(await get.execute({ actor: member(productId, role), productId }))).toEqual({ enabled: false, template: null, defaultTemplate: DEFAULT_ESCALATION_NOTICE_TEMPLATES.es });
  });

  it('offers the suggested text in the language the replies of the product use', async () => {
    const product = (await products.findById(productId)).unwrap();
    expectOk(product.configureReplySettings({ ...product.replySettings, customerLanguage: 'en' }, contexts.create({ actor: member(productId, 'PRODUCT_ADMIN') })));
    expectOk(await products.save(product));
    expect(expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId })).defaultTemplate).toBe(DEFAULT_ESCALATION_NOTICE_TEMPLATES.en);
  });

  it('tells an agent of another product they may not read it, and a member that the product does not exist when it does not', async () => {
    expectErr(await get.execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: member(GHOST, 'AGENT'), productId: GHOST }), ProductNotFoundError);
  });
});
