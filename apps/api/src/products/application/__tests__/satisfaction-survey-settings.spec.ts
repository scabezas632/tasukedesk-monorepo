import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DEFAULT_SATISFACTION_SURVEY_TEMPLATES } from '../../../shared/kernel/satisfaction-survey-template.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidSatisfactionSurveySettingsError, ProductAdministrationNotAllowedError, ProductNotFoundError, SatisfactionReasonRemovalNotAllowedError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { ConfigureSatisfactionSurvey, GetSatisfactionSurveySettings } from '../satisfaction-survey-settings.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADA = '00000000-0000-7000-8000-00000000ad02';
const REASON = '00000000-0000-7000-8000-0000000000c5';
const COMPANY = '00000000-0000-7000-8000-0000000000a1';
const settings = {
  enabled: true,
  delayHours: 48,
  frequencyCapDays: 7,
  scale: SatisfactionScale.THUMBS,
  lowRatingReasons: [{ id: REASON, text: 'Too slow' }],
  lowRatingBellEnabled: true,
  template: 'Rate us: {{survey.link}}',
} as const;

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

describe('the satisfaction survey of a product (ADR-0086 §1): ConfigureSatisfactionSurvey and GetSatisfactionSurveySettings', () => {
  let products: InMemoryProductRepository;
  let topics: InMemoryTopicTreeRepository;
  let configure: ConfigureSatisfactionSurvey;
  let get: GetSatisfactionSurveySettings;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    topics = new InMemoryTopicTreeRepository();
    configure = new ConfigureSatisfactionSurvey(products, topics, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    get = new GetSatisfactionSurveySettings(products, new ProductReadPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('lets the PRODUCT_ADMIN configure it, recording the change and nothing of the text', async () => {
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), ...settings, correlationId: 'corr-1' }));
    expect((await products.findById(productId)).unwrap().satisfactionSurvey).toMatchObject({ enabled: true, delayHours: 48, template: settings.template });
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.satisfaction-survey-configured', { productId }, 'corr-1']]);
  });

  it('refuses a PRODUCT_ADMIN of another product and an AGENT, writing nothing', async () => {
    expectErr(await configure.execute({ actor: member(productId, 'AGENT'), productId, ...settings }), ProductAdministrationNotAllowedError);
    expectErr(await configure.execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId, ...settings }), ProductAdministrationNotAllowedError);
    expect(products.outbox).toEqual([]);
  });

  it('refuses turning it on without {{survey.link}} and an unknown product', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    expect(
      expectErr(
        await configure.execute({ actor: admin, productId, ...settings, lowRatingReasons: [], template: 'Hi {{ticket.number}}' }),
        InvalidSatisfactionSurveySettingsError,
      ).reason,
    ).toBe('SURVEY_LINK_REQUIRED');
    expectErr(await configure.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, ...settings, lowRatingReasons: [] }), ProductNotFoundError);
    expect(products.outbox).toEqual([]);
  });

  it('refuses to drop a stored low-rating reason, writing nothing (ADR-0089 §2)', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    expectOk(await configure.execute({ actor: admin, productId, ...settings }));
    products.outbox.length = 0;
    expectErr(await configure.execute({ actor: admin, productId, ...settings, lowRatingReasons: [] }), SatisfactionReasonRemovalNotAllowedError);
    expect((await products.findById(productId)).unwrap().satisfactionSurvey.lowRatingReasons).toEqual([{ id: REASON, text: 'Too slow', archived: false }]);
    expect(products.outbox).toEqual([]);
  });

  it('lets any agent of the product read it with the default template', async () => {
    expect(expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId }))).toEqual({
      enabled: false,
      delayHours: 24,
      frequencyCapDays: 7,
      scale: SatisfactionScale.THUMBS,
      lowRatingReasons: [],
      lowRatingBellEnabled: true,
      reportMinimumRole: 'PRODUCT_ADMIN',
      excludedCompanyIds: [],
      excludedTopicIds: [],
      template: null,
      defaultTemplate: DEFAULT_SATISFACTION_SURVEY_TEMPLATES.es,
    });
  });

  it('keeps the minimum role that sees the CSAT report when a client leaves it out (ADR-0089 §3)', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    expectOk(await configure.execute({ actor: admin, productId, ...settings, reportMinimumRole: 'AGENT' }));
    expect(expectOk(await get.execute({ actor: admin, productId })).reportMinimumRole).toBe('AGENT');
    expectOk(await configure.execute({ actor: admin, productId, ...settings, delayHours: 12 }));
    expect(expectOk(await get.execute({ actor: admin, productId }))).toMatchObject({ delayHours: 12, reportMinimumRole: 'AGENT' });
  });

  describe('the exclusion list (ADR-0086 §11)', () => {
    const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    // A distinct, deterministic name for every topic a test plants.
    let planted = 0;
    const topicOf = async (ofProduct: string, archived = false): Promise<string> => {
      const found = await topics.findByProduct(ofProduct);
      const tree = found.isSome() ? found.unwrap() : expectOk(TopicTree.plant(ofProduct));
      const id = expectOk(tree.addTopic({ name: `Topic ${String((planted += 1))}`, parentTopicId: null }, system()));
      if (archived) expectOk(tree.archiveTopic(id, system()));
      expectOk(await topics.save(tree));
      return id;
    };

    it('keeps topics of the product, archived ones included, and any company id', async () => {
      const admin = member(productId, 'PRODUCT_ADMIN');
      const [active, archived] = [await topicOf(productId), await topicOf(productId, true)];
      expectOk(await configure.execute({ actor: admin, productId, ...settings, excludedCompanyIds: [COMPANY], excludedTopicIds: [active.toUpperCase(), archived] }));
      expect(expectOk(await get.execute({ actor: admin, productId }))).toMatchObject({ excludedCompanyIds: [COMPANY], excludedTopicIds: [active, archived] });
      expectOk(await configure.execute({ actor: admin, productId, ...settings }));
      expect(expectOk(await get.execute({ actor: admin, productId }))).toMatchObject({ excludedCompanyIds: [COMPANY], excludedTopicIds: [active, archived] });
    });

    it('refuses a topic that is not of the product, writing nothing', async () => {
      const admin = member(productId, 'PRODUCT_ADMIN');
      const elsewhere = await topicOf(OTHER_PRODUCT);
      for (const excludedTopicIds of [[elsewhere], [GHOST]]) {
        const refused = expectErr(await configure.execute({ actor: admin, productId, ...settings, excludedTopicIds }), InvalidSatisfactionSurveySettingsError);
        expect([refused.field, refused.reason]).toEqual(['excludedTopicIds', 'UNKNOWN_TOPIC']);
      }
      expect(products.outbox).toEqual([]);
    });

    it('leaves a list with a value that is not an id to the settings parser, even beside an unknown topic', async () => {
      const admin = member(productId, 'PRODUCT_ADMIN');
      const refused = expectErr(await configure.execute({ actor: admin, productId, ...settings, excludedTopicIds: [GHOST, 'not-an-id'] }), InvalidSatisfactionSurveySettingsError);
      expect(refused.field).toBe('excludedTopicIds');
      expect(refused.reason).not.toBe('UNKNOWN_TOPIC');
      expect(products.outbox).toEqual([]);
    });
  });
});
