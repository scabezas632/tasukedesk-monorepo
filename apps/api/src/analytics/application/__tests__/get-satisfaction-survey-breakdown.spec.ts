import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCsatSurveyFactStore } from '../../../../test/in-memory/in-memory-csat-survey-fact.store.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { Product } from '../../../products/domain/product.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { GetSatisfactionSurveyBreakdown } from '../get-satisfaction-survey-breakdown.js';
import type { CsatSurveyFacts } from '../ports/csat-survey-fact.store.js';
import { SatisfactionReportPolicy } from '../satisfaction-report.policy.js';
import { InMemoryProductReportAccessReader } from '../../../../test/in-memory/in-memory-product-report-access.reader.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const BOB = '00000000-0000-7000-8000-00000000b0b0';
const TEAM = '00000000-0000-7000-8000-0000000000c1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const FROM = new Date('2026-10-01T00:00:00.000Z');
const TO = new Date('2026-11-01T00:00:00.000Z');
const survey = (n: number): string => `00000000-0000-7000-8000-0000000009${n.toString(16).padStart(2, '0')}`;

const agent = (memberships: readonly { productId: string; role: ProductRole }[], tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships,
  teamIds: [],
});

describe('GetSatisfactionSurveyBreakdown: the CSAT report by dimension (ADR-0086 §7, ADR-0089)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  let products: InMemoryProductRepository;
  let facts: InMemoryCsatSurveyFactStore;
  let breakdown: GetSatisfactionSurveyBreakdown;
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
  const send = async (n: number, sentAt: Date, overrides: Partial<CsatSurveyFacts> = {}, rating?: number): Promise<void> => {
    const opened: CsatSurveyFacts = { surveyId: survey(n), productId, ticketId: survey(n), resolutionCycle: 1, assigneeId: ADA, ownerTeamId: TEAM, scale: 'THUMBS', source: 'EMAIL', topicId: null, groupId: null, aliasId: null, ...overrides };
    await facts.recordSent({ ...opened, sentAt });
    if (rating !== undefined) await facts.recordRating({ ...opened, rating, ratedAt: sentAt, reasonIds: [], version: 3 });
  };
  const read = (actor: ActorRef, dimension: 'assignee' | 'ownerTeam' | 'topic' | 'channel', id = productId) => breakdown.execute({ actor, productId: id, from: FROM, to: TO, dimension });
  const admin = () => agent([{ productId, role: 'PRODUCT_ADMIN' }]);

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    facts = new InMemoryCsatSurveyFactStore();
    breakdown = new GetSatisfactionSurveyBreakdown(facts, new InMemoryProductReportAccessReader(products), new SatisfactionReportPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
  });

  it('answers no groups for a period where nothing was sent, with the period and the dimension', async () => {
    expect(expectOk(await read(admin(), 'topic'))).toEqual({ from: FROM.toISOString(), to: TO.toISOString(), dimension: 'topic', groups: [] });
  });

  it('groups the sent cohort of the product by assignee: `to` excluded, another product ignored, the unassigned keyed null, heaviest first', async () => {
    await send(1, FROM, {}, 1);
    await send(2, new Date('2026-10-15T00:00:00.000Z'), {}, 0);
    await send(3, new Date('2026-10-20T00:00:00.000Z'), { assigneeId: BOB });
    await send(4, new Date('2026-10-21T00:00:00.000Z'), { assigneeId: null }, 1);
    await send(5, TO, {}, 1);
    await send(6, new Date('2026-10-22T00:00:00.000Z'), { productId: OTHER_PRODUCT }, 1);
    expect(expectOk(await read(admin(), 'assignee')).groups).toEqual([
      { key: ADA, sentCount: 2, respondedCount: 2, positiveCount: 1, csatPercent: 50, responseRatePercent: 100 },
      { key: BOB, sentCount: 1, respondedCount: 0, positiveCount: 0, csatPercent: null, responseRatePercent: 0 },
      { key: null, sentCount: 1, respondedCount: 1, positiveCount: 1, csatPercent: 100, responseRatePercent: 100 },
    ]);
  });

  it('groups by channel and by topic from the facts of the projection, the ones without a topic keyed null', async () => {
    await send(1, FROM, { source: 'WEB', topicId: TEAM }, 1);
    await send(2, FROM, {}, 1);
    expect(expectOk(await read(admin(), 'channel')).groups.map((group) => group.key)).toEqual(['EMAIL', 'WEB']);
    expect(expectOk(await read(admin(), 'topic')).groups.map((group) => group.key)).toEqual([TEAM, null]);
  });

  it('breaks down only the surveys of the tickets that entered through the group or the alias of the query (ADR-0116 §15)', async () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const ALIAS = '00000000-0000-7000-8000-0000000000f2';
    await send(1, FROM, { source: 'WEB', groupId: GROUP, aliasId: ALIAS }, 1);
    await send(2, FROM, {}, 1);
    const byChannel = (filter: { groupId?: string; aliasId?: string }) => breakdown.execute({ actor: admin(), productId, from: FROM, to: TO, dimension: 'channel', ...filter });
    expect(expectOk(await byChannel({})).groups.map((group) => group.key)).toEqual(['EMAIL', 'WEB']);
    expect(expectOk(await byChannel({ groupId: GROUP })).groups.map((group) => group.key)).toEqual(['WEB']);
    expect(expectOk(await byChannel({ aliasId: ALIAS })).groups.map((group) => group.key)).toEqual(['WEB']);
    expect(expectOk(await byChannel({ aliasId: TEAM })).groups).toEqual([]);
  });

  it('keeps the breakdown by assignee for a SUPERVISOR or above when the product opens the report to agents', async () => {
    await withMinimum('AGENT');
    expect(expectErr(await read(agent([{ productId, role: 'AGENT' }]), 'assignee'), ProductAdministrationNotAllowedError).required).toBe('SUPERVISOR');
    expectOk(await read(agent([{ productId, role: 'AGENT' }]), 'ownerTeam'));
    expectOk(await read(agent([{ productId, role: 'SUPERVISOR' }]), 'assignee'));
  });

  it('follows the minimum of the product for the other dimensions, PRODUCT_ADMIN by default', async () => {
    expectErr(await read(agent([{ productId, role: 'SUPERVISOR' }]), 'channel'), ProductAdministrationNotAllowedError);
    await withMinimum('SUPERVISOR');
    expectOk(await read(agent([{ productId, role: 'SUPERVISOR' }]), 'channel'));
  });

  it('refuses an outsider before telling whether the product exists, a tenant admin without a role, and answers not found to a member', async () => {
    expectErr(await read(agent([]), 'topic', GHOST), ProductAdministrationNotAllowedError);
    expectErr(await read(agent([], true), 'topic'), ProductAdministrationNotAllowedError);
    expectErr(await read(agent([{ productId: GHOST, role: 'PRODUCT_ADMIN' }]), 'topic', GHOST), ProductNotFoundError);
  });

  it('accepts the product id in any letter case', async () => {
    await send(1, FROM, {}, 1);
    expect(expectOk(await read(admin(), 'channel', productId.toUpperCase())).groups).toHaveLength(1);
  });
});
