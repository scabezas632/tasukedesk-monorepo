import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { Product } from '../../../products/domain/product.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { GetSatisfactionSurveyMetrics } from '../get-satisfaction-survey-metrics.js';
import { InMemoryCsatSurveyFactStore } from '../../../../test/in-memory/in-memory-csat-survey-fact.store.js';
import type { CsatSurveyCohortReader } from '../get-satisfaction-survey-metrics.js';
import { SatisfactionReportPolicy } from '../satisfaction-report.policy.js';
import { InMemoryProductReportAccessReader } from '../../../../test/in-memory/in-memory-product-report-access.reader.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const FROM = new Date('2026-10-01T00:00:00.000Z');
const TO = new Date('2026-11-01T00:00:00.000Z');

const agent = (memberships: readonly { productId: string; role: ProductRole }[], tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships,
  teamIds: [],
});

const noRows: CsatSurveyCohortReader = { listSentBetween: () => Promise.resolve([]) };

describe('GetSatisfactionSurveyMetrics: who sees the CSAT report (ADR-0089 §3)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  let products: InMemoryProductRepository;
  let metrics: GetSatisfactionSurveyMetrics;
  let productId: string;

  const withMinimum = async (reportMinimumRole: ProductRole): Promise<void> => {
    const product = (await products.findById(productId)).unwrap();
    expectOk(
      product.configureSatisfactionSurvey(
        { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole, template: null },
        contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } }),
      ),
    );
    expectOk(await products.save(product));
  };

  const read = (actor: ActorRef, id = productId) => metrics.execute({ actor, productId: id, from: FROM, to: TO });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    metrics = new GetSatisfactionSurveyMetrics(noRows, new InMemoryProductReportAccessReader(products), new SatisfactionReportPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
  });

  it('shows the report to the PRODUCT_ADMIN only while the product keeps the default', async () => {
    expect(expectOk(await read(agent([{ productId, role: 'PRODUCT_ADMIN' }]))).sentCount).toBe(0);
    expectErr(await read(agent([{ productId, role: 'SUPERVISOR' }])), ProductAdministrationNotAllowedError);
    expectErr(await read(agent([{ productId, role: 'AGENT' }])), ProductAdministrationNotAllowedError);
  });

  it.each([
    ['AGENT', 'AGENT', true],
    ['AGENT', 'SUPERVISOR', true],
    ['AGENT', 'PRODUCT_ADMIN', true],
    ['SUPERVISOR', 'AGENT', false],
    ['SUPERVISOR', 'SUPERVISOR', true],
    ['SUPERVISOR', 'PRODUCT_ADMIN', true],
    ['PRODUCT_ADMIN', 'AGENT', false],
    ['PRODUCT_ADMIN', 'SUPERVISOR', false],
    ['PRODUCT_ADMIN', 'PRODUCT_ADMIN', true],
  ] as const)('with minimum %s, an agent whose role is %s sees it: %s', async (minimum, role, allowed) => {
    await withMinimum(minimum);
    const result = await read(agent([{ productId, role }]));
    if (allowed) expectOk(result);
    else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe(minimum);
  });

  it('never shows it to the tenant admin without a role in the product, whatever the minimum', async () => {
    await withMinimum('AGENT');
    expect(expectErr(await read(agent([], true)), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
  });

  it('judges a tenant admin with a role in the product by that role only', async () => {
    await withMinimum('PRODUCT_ADMIN');
    expectErr(await read(agent([{ productId, role: 'AGENT' }], true)), ProductAdministrationNotAllowedError);
    expectOk(await read(agent([{ productId, role: 'PRODUCT_ADMIN' }], true)));
  });

  it('refuses an agent of another product, an agent without roles and a service', async () => {
    await withMinimum('AGENT');
    expectErr(await read(agent([{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }])), ProductAdministrationNotAllowedError);
    expectErr(await read(agent([])), ProductAdministrationNotAllowedError);
    expectErr(await read({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId, apiKeyId: GHOST, scopes: [] }), ProductAdministrationNotAllowedError);
  });

  it('refuses an outsider before telling whether the product exists, and answers not found to a member', async () => {
    expectErr(await read(agent([]), GHOST), ProductAdministrationNotAllowedError);
    expectErr(await read(agent([{ productId: GHOST, role: 'PRODUCT_ADMIN' }]), GHOST), ProductNotFoundError);
  });

  it('accepts the product id in any letter case', async () => {
    expectOk(await read(agent([{ productId, role: 'PRODUCT_ADMIN' }]), productId.toUpperCase()));
  });

  it('computes the report from the CSAT projection of analytics (ADR-0089 §1)', async () => {
    const facts = new InMemoryCsatSurveyFactStore();
    const survey = { productId, resolutionCycle: 1, assigneeId: null, ownerTeamId: OTHER_PRODUCT, scale: SatisfactionScale.THUMBS, source: 'EMAIL', topicId: null, groupId: null, aliasId: null } as const;
    const sentAt = new Date('2026-10-10T00:00:00.000Z');
    await facts.recordSent({ ...survey, surveyId: GHOST, ticketId: GHOST, sentAt });
    await facts.recordRating({ ...survey, surveyId: GHOST, ticketId: GHOST, rating: 0, ratedAt: sentAt, reasonIds: [ADA], version: 3 });
    await facts.recordSent({ ...survey, surveyId: OTHER_PRODUCT, ticketId: OTHER_PRODUCT, sentAt });
    const report = new GetSatisfactionSurveyMetrics(facts, new InMemoryProductReportAccessReader(products), new SatisfactionReportPolicy());
    const view = expectOk(await report.execute({ actor: agent([{ productId, role: 'PRODUCT_ADMIN' }]), productId, from: FROM, to: TO }));
    expect(view).toMatchObject({ sentCount: 2, respondedCount: 1, csatPercent: 0, responseRatePercent: 50, lowRatingReasons: [{ reasonId: ADA, count: 1 }], from: FROM.toISOString(), to: TO.toISOString() });
  });

  it('reads only the surveys of the tickets that entered through the group and the alias of the query (ADR-0116 §15)', async () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const ALIAS = '00000000-0000-7000-8000-0000000000f2';
    const OTHER_ALIAS = '00000000-0000-7000-8000-0000000000f3';
    const facts = new InMemoryCsatSurveyFactStore();
    const survey = { productId, resolutionCycle: 1, assigneeId: null, ownerTeamId: OTHER_PRODUCT, scale: SatisfactionScale.THUMBS, source: 'WEB', topicId: null } as const;
    const sentAt = new Date('2026-10-10T00:00:00.000Z');
    await facts.recordSent({ ...survey, surveyId: GHOST, ticketId: GHOST, sentAt, groupId: GROUP, aliasId: ALIAS });
    await facts.recordSent({ ...survey, surveyId: OTHER_PRODUCT, ticketId: OTHER_PRODUCT, sentAt, groupId: GROUP, aliasId: OTHER_ALIAS });
    await facts.recordSent({ ...survey, surveyId: ADA, ticketId: ADA, sentAt, groupId: null, aliasId: null });
    const report = new GetSatisfactionSurveyMetrics(facts, new InMemoryProductReportAccessReader(products), new SatisfactionReportPolicy());
    const actor = agent([{ productId, role: 'PRODUCT_ADMIN' }]);
    expect(expectOk(await report.execute({ actor, productId, from: FROM, to: TO })).sentCount).toBe(3);
    expect(expectOk(await report.execute({ actor, productId, from: FROM, to: TO, groupId: GROUP })).sentCount).toBe(2);
    expect(expectOk(await report.execute({ actor, productId, from: FROM, to: TO, aliasId: ALIAS })).sentCount).toBe(1);
    expect(expectOk(await report.execute({ actor, productId, from: FROM, to: TO, groupId: GROUP.toUpperCase(), aliasId: OTHER_ALIAS })).sentCount).toBe(1);
  });
});
