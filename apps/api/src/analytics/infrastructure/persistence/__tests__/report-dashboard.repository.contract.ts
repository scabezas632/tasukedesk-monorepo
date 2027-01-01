import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { ReportDashboard } from '../../../domain/report-dashboard.js';
import type { ReportDashboardContent } from '../../../domain/report-dashboard.js';
import type { ReportDashboardRepository } from '../../../domain/report-dashboard.repository.js';

export interface ReportDashboardRepositoryWorld {
  readonly repository: ReportDashboardRepository;
  reset(): Promise<void>;
  /** The events written with the dashboards, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ID = '00000000-0000-7000-8000-0000000000c1';

/** Every kind of value a card stores: ids, codes, options of a field and «without». */
const CONTENT: ReportDashboardContent = {
  name: 'Soporte',
  periodDays: 90,
  minimumRole: 'AGENT',
  cards: [
    { title: 'A figure', measure: 'FIRST_RESPONSE_TIME', hours: 'BUSINESS', groupings: [], filters: [{ by: 'TOPIC', values: [ID, null] }, { by: 'PRIORITY', values: ['HIGH'] }], shape: 'FIGURE', place: { x: 0, y: 0, w: 12, h: 8 } },
    {
      title: 'By field',
      measure: 'TICKETS_CREATED',
      hours: null,
      groupings: [{ by: 'TIME', step: 'MONTH' }, { by: 'CUSTOM_FIELD', fieldId: ID }],
      filters: [{ by: 'CUSTOM_FIELD', fieldId: ID, values: ['north', null] }],
      shape: 'LINE',
      place: { x: 3, y: 9, w: 21, h: 11 },
    },
  ],
};

/** The suite both the in-memory and the Mongo repository must pass (ADR-0192). */
export function reportDashboardRepositoryContract(make: () => Promise<ReportDashboardRepositoryWorld>): void {
  let world: ReportDashboardRepositoryWorld;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-31T12:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const stored = async (productId = PRODUCT): Promise<ReportDashboard> => {
    const made = expectOk(ReportDashboard.create(productId, CONTENT, ctx()));
    expectOk(await world.repository.save(made));
    return (await world.repository.findById(made.id)).unwrap();
  };

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('stores a dashboard with its event and reads it back whole', async () => {
    const made = expectOk(ReportDashboard.create(PRODUCT, CONTENT, ctx()));
    expectOk(await world.repository.save(made));

    expect((await world.repository.findById(made.id.toUpperCase())).unwrap().toSnapshot()).toEqual({ ...made.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: 'analytics.report-dashboard-created', payload: { reportDashboardId: made.id, productId: PRODUCT, minimumRole: 'AGENT' } }]);
  });

  it('writes an edit once: the one made on the older version is refused, with no event', async () => {
    const first = await stored();
    const second = (await world.repository.findById(first.id)).unwrap();
    expectOk(first.update({ ...CONTENT, name: 'First', cards: [] }, ctx()));
    expectOk(second.update({ ...CONTENT, name: 'Second', cards: [] }, ctx()));

    expectOk(await world.repository.save(first));
    expectErr(await world.repository.save(second), ConcurrencyError);

    expect((await world.repository.findById(first.id)).unwrap().toSnapshot()).toMatchObject({ name: 'First', version: 2, cards: [] });
    expect((await world.events()).map(({ type }) => type)).toEqual(['analytics.report-dashboard-created', 'analytics.report-dashboard-updated']);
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
    expect((await world.events()).map(({ type }) => type)).toEqual(['analytics.report-dashboard-created', 'analytics.report-dashboard-updated', 'analytics.report-dashboard-deleted']);
  });

  it('lists and counts the ones of a product, in the order they were created', async () => {
    const [a, b] = [await stored(), await stored()];
    await stored(OTHER_PRODUCT);

    expect((await world.repository.listByProduct(PRODUCT)).map(({ id }) => id)).toEqual([a.id, b.id]);
    expect(await world.repository.countByProduct(PRODUCT)).toBe(2);
    expect(await world.repository.listByProduct('not-an-id')).toEqual([]);
    expect(await world.repository.countByProduct('not-an-id')).toBe(0);
    expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
  });

  it('never crosses a tenant', async () => {
    const mine = await stored();

    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findById(mine.id)).isNone()).toBe(true);
      expect(await world.repository.listByProduct(PRODUCT)).toEqual([]);
      expect(await world.repository.countByProduct(PRODUCT)).toBe(0);
    });
  });
}
