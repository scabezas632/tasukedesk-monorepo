import { analyticsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { inColumn } from '../../../../test/support/report-cards.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidReportCardError, InvalidReportDashboardError } from '../report-dashboard.errors.js';
import { ReportDashboard } from '../report-dashboard.js';
import type { ReportDashboardCardInput, ReportDashboardContent } from '../report-dashboard.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';
const clock = new FakeClock(new Date('2026-12-31T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

const card = (over: Partial<ReportDashboardCardInput> = {}): ReportDashboardCardInput => ({
  title: 'Created',
  measure: 'TICKETS_CREATED',
  hours: null,
  groupings: [{ by: 'TIME', step: 'WEEK' }],
  filters: [],
  shape: 'LINE',
  place: { x: 0, y: 0, w: 12, h: 8 },
  ...over,
});
const content = (over: Partial<ReportDashboardContent> = {}): ReportDashboardContent => ({ name: 'General', periodDays: 30, minimumRole: 'SUPERVISOR', cards: [card()], ...over });
const created = (over: Partial<ReportDashboardContent> = {}): ReportDashboard => expectOk(ReportDashboard.create(PRODUCT, content(over), ctx()));
/** As it is once stored: at version 1 and with nothing to record. */
const stored = (over: Partial<ReportDashboardContent> = {}): ReportDashboard => ReportDashboard.fromSnapshot({ ...created(over).toSnapshot(), version: 1 });
const contentOf = (dashboard: ReportDashboard): ReportDashboardContent => dashboard.toSnapshot();
const typesOf = (dashboard: ReportDashboard): string[] => dashboard.peekEvents().map(({ type }) => type);

describe('a report dashboard (ADR-0192 §1)', () => {
  it('is created for a product, with an id for each card and an event of ids alone', () => {
    const dashboard = created({ name: '  Soporte  ', cards: inColumn([card(), card({ title: 'Again' })]) });
    const { id, cards, ...rest } = dashboard.toSnapshot();

    expect(rest).toEqual({ version: 0, productId: PRODUCT, name: 'Soporte', periodDays: 30, minimumRole: 'SUPERVISOR', createdAt: clock.now(), updatedAt: clock.now() });
    expect(new Set(cards.map((one) => one.id)).size).toBe(2);
    expect(cards.map(({ title }) => title)).toEqual(['Created', 'Again']);
    const [event, ...others] = dashboard.peekEvents();
    expect(others).toEqual([]);
    expect(event).toMatchObject({ type: 'analytics.report-dashboard-created', aggregateId: id, payload: { reportDashboardId: id, productId: PRODUCT, minimumRole: 'SUPERVISOR' } });
    expect(analyticsEventSchemas['analytics.report-dashboard-created'].safeParse(event?.payload).success).toBe(true);
  });

  it('may have no cards yet', () => {
    expect(created({ cards: [] }).toSnapshot().cards).toEqual([]);
  });

  it.each<[string, Partial<ReportDashboardContent>, string, string]>([
    ['no name', { name: '  ' }, 'name', 'REQUIRED'],
    ['a long name', { name: 'a'.repeat(81) }, 'name', 'TOO_LONG'],
    ['no days', { periodDays: 0 }, 'periodDays', 'INVALID'],
    ['part of a day', { periodDays: 1.5 }, 'periodDays', 'INVALID'],
    ['more than a year', { periodDays: 367 }, 'periodDays', 'INVALID'],
    ['thirteen cards', { cards: Array.from({ length: 13 }, () => card()) }, 'cards', 'TOO_MANY'],
    ['a card it does not have', { cards: [card({ id: UNKNOWN })] }, 'cards', 'INVALID'],
  ])('refuses %s', (_, over, field, reason) => {
    expect(expectErr(ReportDashboard.create(PRODUCT, content(over), ctx()), InvalidReportDashboardError)).toMatchObject({ field, reason, problemField: { field, reason } });
  });

  it('takes a year of days and twelve cards', () => {
    expect(created({ periodDays: 366, cards: inColumn(Array.from({ length: 12 }, () => card())) }).toSnapshot().cards).toHaveLength(12);
  });

  it('says which card breaks a rule', () => {
    const refused = expectErr(ReportDashboard.create(PRODUCT, content({ cards: [card(), card({ title: '' })] }), ctx()), InvalidReportCardError);

    expect(refused).toMatchObject({ field: 'title', reason: 'REQUIRED', problemField: { field: 'cards.1.title', reason: 'REQUIRED' } });
  });

  it('refuses two cards on the same cell, and says which one', () => {
    const at = (x: number, y: number) => card({ place: { x, y, w: 12, h: 8 } });
    const refused = expectErr(ReportDashboard.create(PRODUCT, content({ cards: [at(0, 0), at(12, 0), at(11, 7)] }), ctx()), InvalidReportCardError);

    expect(refused).toMatchObject({ field: 'place', reason: 'OVERLAPS', problemField: { field: 'cards.2.place', reason: 'OVERLAPS' } });
    expect(created({ cards: [at(0, 0), at(12, 0), at(6, 8), at(0, 40)] }).toSnapshot().cards).toHaveLength(4);
  });

  it('keeps its cards in the order they are read, whatever the order they came in', () => {
    const at = (title: string, x: number, y: number) => card({ title, place: { x, y, w: 12, h: 8 } });
    const { cards } = created({ cards: [at('Last', 0, 20), at('Right', 12, 0), at('Left', 0, 0)] }).toSnapshot();

    expect(cards.map(({ title }) => title)).toEqual(['Left', 'Right', 'Last']);
  });

  it('keeps the id of a card that is edited or moved, and gives one to a new card', () => {
    const dashboard = stored({ cards: inColumn([card({ title: 'A' }), card({ title: 'B' })]) });
    const [a, b] = dashboard.toSnapshot().cards;
    if (a === undefined || b === undefined) throw new Error('two cards');
    clock.advance({ seconds: 60 });

    expectOk(dashboard.update({ ...contentOf(dashboard), cards: inColumn([{ ...b, title: 'B2' }, card({ title: 'C' }), a]) }, ctx()));

    const { cards, updatedAt } = dashboard.toSnapshot();
    expect(cards.map(({ title }) => title)).toEqual(['B2', 'C', 'A']);
    expect([cards[0]?.id, cards[2]?.id]).toEqual([b.id, a.id]);
    expect([a.id, b.id]).not.toContain(cards[1]?.id);
    expect(updatedAt).toEqual(clock.now());
    expect(typesOf(dashboard)).toEqual(['analytics.report-dashboard-updated']);
  });

  it('refuses the same card twice, and changes nothing when it refuses', () => {
    const dashboard = stored();
    const before = dashboard.toSnapshot();
    const [one] = before.cards;
    if (one === undefined) throw new Error('one card');

    expect(expectErr(dashboard.update({ ...before, cards: [one, one] }, ctx()), InvalidReportDashboardError)).toMatchObject({ field: 'cards', reason: 'REPEATED' });
    expect(dashboard.toSnapshot()).toEqual(before);
    expect(typesOf(dashboard)).toEqual([]);
  });

  it('records nothing when nothing changed', () => {
    const dashboard = stored();

    expectOk(dashboard.update(contentOf(dashboard), ctx()));

    expect(typesOf(dashboard)).toEqual([]);
  });

  it('is deleted once', () => {
    const dashboard = stored();
    dashboard.delete(ctx());
    dashboard.delete(ctx());

    expect(dashboard.isDeleted).toBe(true);
    expect(typesOf(dashboard)).toEqual(['analytics.report-dashboard-deleted']);
  });
});
