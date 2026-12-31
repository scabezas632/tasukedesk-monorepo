import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryReportDashboardRepository, InMemoryReportDashboardSeeds } from '../../../../test/in-memory/in-memory-report-dashboard.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ReportDashboard } from '../../domain/report-dashboard.js';
import { SeedInitialReportDashboard } from '../seed-initial-report-dashboard.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const NOW = new Date('2026-12-31T12:00:00.000Z');

describe('SeedInitialReportDashboard: every product starts with «General» (ADR-0192 §7)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
  let dashboards: InMemoryReportDashboardRepository;
  let products: Set<string>;
  let seed: (productId?: string) => Promise<void>;

  beforeEach(() => {
    dashboards = new InMemoryReportDashboardRepository();
    products = new Set([PRODUCT]);
    const useCase = new SeedInitialReportDashboard({
      dashboards,
      seeds: new InMemoryReportDashboardSeeds(),
      products: { namesOf: (ids) => Promise.resolve(new Map(ids.filter((id) => products.has(id)).map((id) => [id, 'A product']))) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts,
    });
    seed = (productId = PRODUCT) => useCase.execute({ tenantId: TEST_TENANT_ID, productId });
  });
  const stored = async () => (await dashboards.listByProduct(PRODUCT)).map((dashboard) => dashboard.toSnapshot());

  it('gives it the figures of the decision, for supervisors and admins', async () => {
    await seed(PRODUCT.toUpperCase());
    const [general, ...others] = await stored();
    expect(others).toEqual([]);
    expect(general).toMatchObject({ productId: PRODUCT, name: 'General', periodDays: 30, minimumRole: 'SUPERVISOR' });
    expect(general?.cards.map(({ measure, shape, groupings }) => [measure, shape, ...groupings.map((grouping) => (grouping.by === 'TIME' ? grouping.step : grouping.by))])).toEqual([
      ['TICKETS_CREATED', 'BARS', 'WEEK'],
      ['TICKETS_RESOLVED', 'BARS', 'WEEK'],
      ['TICKETS_OPEN', 'FIGURE'],
      ['ESCALATIONS_OPENED', 'BARS', 'TEAM'],
      ['FIRST_RESPONSE_TIME', 'FIGURE'],
      ['RESOLUTION_TIME', 'FIGURE'],
      ['FIRST_RESPONSE_SLA', 'FIGURE'],
      ['RESOLUTION_SLA', 'FIGURE'],
      ['TICKETS_CREATED', 'BARS', 'TOPIC'],
    ]);
    expect(dashboards.outbox.map(({ type }) => type)).toEqual(['analytics.report-dashboard-created']);
  });

  it('gives it once, whatever happened to it since', async () => {
    await seed();
    await seed();
    expect(await stored()).toHaveLength(1);

    const [general] = await dashboards.listByProduct(PRODUCT);
    (general as ReportDashboard).delete(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    expectOk(await dashboards.save(general as ReportDashboard));
    await seed();
    expect(await stored()).toEqual([]);
  });

  it('gives nothing to a product that is no longer there', async () => {
    products.clear();
    await seed();
    expect(await stored()).toEqual([]);
    expect(dashboards.outbox).toEqual([]);
  });
});
