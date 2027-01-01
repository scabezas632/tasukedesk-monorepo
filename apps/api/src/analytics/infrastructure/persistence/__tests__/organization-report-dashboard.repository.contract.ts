import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { OrganizationReportDashboard } from '../../../domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardContent } from '../../../domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardRepository } from '../../../domain/organization-report-dashboard.repository.js';

export interface OrganizationReportDashboardRepositoryWorld {
  readonly repository: OrganizationReportDashboardRepository;
  reset(): Promise<void>;
  /** The events written with the dashboards, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload' | 'productId'>[]>;
}

const [SUPPORT, BILLING] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2'];
const FIELD = '00000000-0000-7000-8000-0000000000f1';

const CONTENT: OrganizationReportDashboardContent = {
  productIds: [BILLING, SUPPORT],
  name: 'Todos',
  periodDays: 90,
  minimumRole: 'AGENT',
  cards: [
    {
      title: 'By product',
      measure: 'TICKETS_CREATED',
      hours: null,
      groupings: [{ by: 'OWN_PRODUCT' }, { by: 'CUSTOM_FIELD', fieldId: FIELD }],
      filters: [{ by: 'OWN_PRODUCT', values: [SUPPORT] }, { by: 'PRODUCT_GROUP', values: [FIELD] }, { by: 'ALIAS', values: [FIELD, null] }, { by: 'PRIORITY', values: ['HIGH'] }],
      shape: 'BARS',
      place: { x: 0, y: 0, w: 12, h: 8 },
    },
  ],
};

/** The suite both the in-memory and the Mongo repository must pass (ADR-0192 §8). */
export function organizationReportDashboardRepositoryContract(make: () => Promise<OrganizationReportDashboardRepositoryWorld>): void {
  let world: OrganizationReportDashboardRepositoryWorld;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2027-01-01T12:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const stored = async (): Promise<OrganizationReportDashboard> => {
    const made = expectOk(OrganizationReportDashboard.create(CONTENT, ctx()));
    expectOk(await world.repository.save(made));
    return (await world.repository.findById(made.id)).unwrap();
  };

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('stores a dashboard with its event, of no product, and reads it back whole with its products in order', async () => {
    const made = expectOk(OrganizationReportDashboard.create(CONTENT, ctx()));
    expectOk(await world.repository.save(made));

    expect((await world.repository.findById(made.id.toUpperCase())).unwrap().toSnapshot()).toEqual({ ...made.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([
      { type: 'analytics.organization-report-dashboard-created', productId: null, payload: { reportDashboardId: made.id, productIds: [BILLING, SUPPORT], minimumRole: 'AGENT' } },
    ]);
  });

  it('writes an edit once: the one made on the older version is refused, with no event', async () => {
    const first = await stored();
    const second = (await world.repository.findById(first.id)).unwrap();
    expectOk(first.update({ ...CONTENT, name: 'First', cards: [] }, ctx()));
    expectOk(second.update({ ...CONTENT, name: 'Second', cards: [] }, ctx()));

    expectOk(await world.repository.save(first));
    expectErr(await world.repository.save(second), ConcurrencyError);

    expect((await world.repository.findById(first.id)).unwrap().toSnapshot()).toMatchObject({ name: 'First', version: 2, cards: [] });
    expect((await world.events()).map(({ type }) => type)).toEqual(['analytics.organization-report-dashboard-created', 'analytics.organization-report-dashboard-updated']);
  });

  it('removes a deleted one with its event, and refuses to delete an older version', async () => {
    const dashboard = await stored();
    const stale = (await world.repository.findById(dashboard.id)).unwrap();
    expectOk(dashboard.update({ ...CONTENT, name: 'Edited', cards: [] }, ctx()));
    expectOk(await world.repository.save(dashboard));
    stale.delete(ctx());
    expectErr(await world.repository.save(stale), ConcurrencyError);

    const current = (await world.repository.findById(dashboard.id)).unwrap();
    current.delete(ctx());
    expectOk(await world.repository.save(current));

    expect((await world.repository.findById(dashboard.id)).isNone()).toBe(true);
    expect((await world.events()).map(({ type }) => type).at(-1)).toBe('analytics.organization-report-dashboard-deleted');
  });

  it('lists and counts the ones of the organization, in the order they were created, and no other tenant finds them', async () => {
    const [a, b] = [await stored(), await stored()];

    expect((await world.repository.list()).map(({ id }) => id)).toEqual([a.id, b.id]);
    expect(await world.repository.count()).toBe(2);
    expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findById(a.id)).isNone()).toBe(true);
      expect(await world.repository.list()).toEqual([]);
      expect(await world.repository.count()).toBe(0);
    });
  });
}
