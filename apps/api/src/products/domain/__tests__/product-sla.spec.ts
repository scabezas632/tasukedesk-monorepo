import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../product.js';
import type { ProductSnapshot } from '../product.js';
import { InvalidProductDataError, InvalidSlaSettingsError } from '../product.errors.js';
import { calendarOf, DEFAULT_CUSTOMER_SLA_TARGETS, MAX_CALENDAR_HISTORY, DEFAULT_LEVEL_SLA_TARGETS, levelTargetsAt, MAX_LEVEL_TARGET_ROWS, MAX_SLA_TARGET_MINUTES } from '../product-sla.js';
import type { ProductSlaSettings } from '../product-sla.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] },
});
const TEAM_A = '00000000-0000-7000-8000-0000000000a1';
const TEAM_B = '00000000-0000-7000-8000-0000000000b1';
const NINE_TO_SIX = [{ start: '09:00', end: '18:00' }];
const CLOSED: readonly { start: string; end: string }[] = [];
const DEFAULT_WEEK = { MONDAY: NINE_TO_SIX, TUESDAY: NINE_TO_SIX, WEDNESDAY: NINE_TO_SIX, THURSDAY: NINE_TO_SIX, FRIDAY: NINE_TO_SIX, SATURDAY: CLOSED, SUNDAY: CLOSED };

const product = (): Product => {
  const created = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};
const settings = (overrides: Partial<ProductSlaSettings> = {}): ProductSlaSettings => ({ ...product().sla, ...overrides });

describe('the SLA settings of a product (ADR-0058 §1, §2, §3, §6, §8)', () => {
  describe('at creation', () => {
    it('are seeded ON with the defaults of ADR-0058 §8, in the zone the creator chose', () => {
      expect(product().sla).toEqual({
        enabled: true,
        pauseOnHold: false,
        measureFirstResponse: true,
        unmeasuredTakeTeamIds: [],
        calendar: { timeZone: 'America/Santiago', weeklySchedule: DEFAULT_WEEK, holidays: [] },
        customerTargets: {
          URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
          HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
          NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
          LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
        },
        defaultLevelTargets: {
          URGENT: { takeMinutes: 30, resolveMinutes: 240 },
          HIGH: { takeMinutes: 120, resolveMinutes: 540 },
          NORMAL: { takeMinutes: 240, resolveMinutes: 1080 },
          LOW: { takeMinutes: 540, resolveMinutes: 2160 },
        },
        levelTargets: [],
      });
      expect(product().toSnapshot().sla).toEqual(product().sla);
    });

    it.each([['an unknown zone', 'Mars/Olympus_Mons'], ['an empty zone', ''], ['a fixed offset instead of an IANA zone', '+03:00'], ['a negative offset', '-0500']])('refuses %s, naming the field only', (_, timeZone) => {
      const refused = expectErr(Product.create({ name: 'Acme', prefix: 'ACM', timeZone }, ctx), InvalidProductDataError);
      expect(refused.field).toBe('timeZone');
      expect(refused.message).toBe('Invalid product data: timeZone');
      expect(refused.message).not.toContain(timeZone || 'never-empty');
    });
  });

  describe('of a product stored before ADR-0058', () => {
    const stored = (): Product => {
      const snapshot: Partial<ProductSnapshot> = product().toSnapshot();
      delete snapshot.sla; // a document of before ADR-0058 has no such field
      return Product.fromSnapshot(snapshot as Omit<ProductSnapshot, 'sla'>);
    };

    it('read as OFF, with the default targets and hours over a UTC placeholder the clocks never run on', () => {
      expect(stored().toSnapshot().sla).toBeNull();
      expect(stored().sla).toEqual({ ...product().sla, enabled: false, calendar: { timeZone: 'UTC', weeklySchedule: DEFAULT_WEEK, holidays: [] } });
    });

    it('are stored as soon as a PRODUCT_ADMIN configures them, even with the defaults', () => {
      const p = stored();
      expectOk(p.configureSla(p.sla, ctx));
      expect(p.toSnapshot().sla).toEqual(p.sla);
      expect(p.peekEvents().map((e) => e.type)).toEqual(['products.sla-configured']);
    });
  });

  describe('configureSla', () => {
    it('keeps a normalized calendar: every weekday, intervals in order, holidays sorted once', () => {
      const p = product();
      const calendar = {
        timeZone: 'Europe/Madrid',
        weeklySchedule: { SATURDAY: [{ start: '14:00', end: '18:00' }, { start: '08:00', end: '12:30' }] },
        holidays: ['2026-12-25', '2026-01-01', '2026-12-25'],
      };
      expectOk(p.configureSla(settings({ calendar }), ctx));
      expect(p.sla.calendar).toEqual({
        timeZone: 'Europe/Madrid',
        weeklySchedule: { MONDAY: [], TUESDAY: [], WEDNESDAY: [], THURSDAY: [], FRIDAY: [], SATURDAY: [{ start: '08:00', end: '12:30' }, { start: '14:00', end: '18:00' }], SUNDAY: [] },
        holidays: ['2026-01-01', '2026-12-25'],
      });
    });

    it('keeps the targets, the flags and the level rows in level order, and records that they changed with the id only', () => {
      const p = product();
      const level3 = { ...DEFAULT_LEVEL_SLA_TARGETS, URGENT: { takeMinutes: 15, resolveMinutes: 120 } };
      const level2 = { ...DEFAULT_LEVEL_SLA_TARGETS, LOW: { takeMinutes: 600, resolveMinutes: 3000 } };
      const next = settings({
        enabled: false,
        pauseOnHold: true,
        measureFirstResponse: false,
        customerTargets: { ...DEFAULT_CUSTOMER_SLA_TARGETS, URGENT: { firstResponseMinutes: 30, resolutionMinutes: 240 } },
        levelTargets: [{ level: 3, targets: level3 }, { level: 2, targets: level2 }],
      });
      expectOk(p.configureSla(next, ctx));

      expect(p.sla).toEqual({ ...next, levelTargets: [{ level: 2, targets: level2 }, { level: 3, targets: level3 }] });
      expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.sla-configured', { productId: p.id }]]);
    });

    it.each(['UTC', 'Etc/GMT+3', 'America/Argentina/Buenos_Aires'])('accepts the IANA zone %s', (timeZone) => {
      const p = product();
      expectOk(p.configureSla(settings({ calendar: { ...p.sla.calendar, timeZone } }), ctx));
      expect(p.sla.calendar.timeZone).toBe(timeZone);
    });

    it('records a change of the first-response switch alone (ADR-0135 §1), keeping every first-response target as it was', () => {
      const p = product();
      const targets = p.sla.customerTargets;
      expectOk(p.configureSla(settings({ measureFirstResponse: false }), ctx));
      expect(p.sla.measureFirstResponse).toBe(false);
      expect(p.sla.customerTargets).toEqual(targets);
      expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.sla-configured', { productId: p.id }]]);
    });

    it('validates the first-response targets whatever the switch says (ADR-0135 §1)', () => {
      const p = product();
      const bad = { ...p.sla.customerTargets, HIGH: { firstResponseMinutes: 0, resolutionMinutes: 1080 } };
      expectErr(p.configureSla(settings({ measureFirstResponse: false, customerTargets: bad }), ctx), InvalidSlaSettingsError);
    });

    it('reads a product stored without the switch as measuring the first response (ADR-0135 §1: no migration)', () => {
      const snapshot = product().toSnapshot();
      // A document of before ADR-0135 has no such field.
      const storedSla = Object.fromEntries(Object.entries({ ...snapshot.sla }).filter(([key]) => key !== 'measureFirstResponse')) as unknown as ProductSlaSettings;
      const stored = Product.fromSnapshot({ ...snapshot, sla: storedSla });
      expect(stored.sla.measureFirstResponse).toBe(true);
      expect(stored.toSnapshot().sla?.measureFirstResponse).toBe(true);
    });

    it('records a change of the teams without a take clock alone (ADR-0136 §1), keeping them unique and sorted', () => {
      const p = product();
      expect(p.sla.unmeasuredTakeTeamIds).toEqual([]); // on for every team by default
      const targets = p.sla.defaultLevelTargets;
      expectOk(p.configureSla(settings({ unmeasuredTakeTeamIds: [TEAM_B, TEAM_A, TEAM_B] }), ctx));
      expect(p.sla.unmeasuredTakeTeamIds).toEqual([TEAM_A, TEAM_B]);
      expect(p.sla.defaultLevelTargets).toEqual(targets); // the take targets stay stored and validated
      expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.sla-configured', { productId: p.id }]]);
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.configureSla(settings({ unmeasuredTakeTeamIds: [TEAM_A, TEAM_B] }), ctx)); // the same list in another order is no change
      expect(p.peekEvents()).toEqual([]);
      expectOk(p.configureSla(settings({ unmeasuredTakeTeamIds: [] }), ctx));
      expect(p.sla.unmeasuredTakeTeamIds).toEqual([]);
      expect(p.peekEvents().map((e) => e.type)).toEqual(['products.sla-configured']);
    });

    it('reads a product stored without the list as having none (ADR-0136 §5: no migration)', () => {
      const snapshot = product().toSnapshot();
      const storedSla = Object.fromEntries(Object.entries({ ...snapshot.sla }).filter(([key]) => key !== 'unmeasuredTakeTeamIds')) as unknown as ProductSlaSettings;
      const stored = Product.fromSnapshot({ ...snapshot, sla: storedSla });
      expect(stored.sla.unmeasuredTakeTeamIds).toEqual([]);
      expect(stored.toSnapshot().sla?.unmeasuredTakeTeamIds).toEqual([]);
    });

    it('records nothing when the same settings are saved again', () => {
      const p = product();
      expectOk(p.configureSla(p.sla, ctx));
      expect(p.peekEvents()).toEqual([]);
    });

    it.each([
      ['an unknown zone', { timeZone: 'Nowhere/City', weeklySchedule: DEFAULT_WEEK, holidays: [] }, 'UNKNOWN_TIME_ZONE'],
      ['a fixed offset instead of an IANA zone (ADR-0058 §2)', { timeZone: '+03:00', weeklySchedule: DEFAULT_WEEK, holidays: [] }, 'UNKNOWN_TIME_ZONE'],
      ['a time that does not exist', { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '25:00' }] }, holidays: [] }, 'INVALID_TIME'],
      ['an interval that ends before it starts', { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '18:00', end: '09:00' }] }, holidays: [] }, 'EMPTY_INTERVAL'],
      ['overlapping intervals', { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '13:00' }, { start: '12:00', end: '18:00' }] }, holidays: [] }, 'OVERLAPPING_INTERVALS'],
      ['a week with no opening hours', { timeZone: 'UTC', weeklySchedule: {}, holidays: [] }, 'NO_OPENING_HOURS'],
      ['a holiday that is not a date', { timeZone: 'UTC', weeklySchedule: DEFAULT_WEEK, holidays: ['2026-02-30'] }, 'INVALID_HOLIDAY'],
    ])('refuses a calendar with %s, naming the kind of problem and changing nothing', (_, calendar, reason) => {
      const p = product();
      const before = p.sla;
      const refused = expectErr(p.configureSla(settings({ calendar }), ctx), InvalidSlaSettingsError);
      expect([refused.field, refused.reason]).toEqual(['calendar', reason]);
      expect(p.sla).toEqual(before);
      expect(p.peekEvents()).toEqual([]);
    });

    const target = (value: number) => ({ firstResponseMinutes: value, resolutionMinutes: 480 });
    it.each([
      ['zero', 0],
      ['a negative number', -5],
      ['a fraction of a minute', 1.5],
      ['more than a year of minutes', MAX_SLA_TARGET_MINUTES + 1],
      ['not a number', Number.NaN],
    ])('refuses a customer target of %s', (_, value) => {
      const refused = expectErr(product().configureSla(settings({ customerTargets: { ...DEFAULT_CUSTOMER_SLA_TARGETS, HIGH: target(value) } }), ctx), InvalidSlaSettingsError);
      expect([refused.field, refused.reason]).toEqual(['customerTargets', 'INVALID_TARGET']);
    });

    it('accepts targets of one minute and of a whole year of minutes', () => {
      const p = product();
      expectOk(p.configureSla(settings({ customerTargets: { ...DEFAULT_CUSTOMER_SLA_TARGETS, LOW: { firstResponseMinutes: 1, resolutionMinutes: MAX_SLA_TARGET_MINUTES } } }), ctx));
      expect(p.sla.customerTargets.LOW).toEqual({ firstResponseMinutes: 1, resolutionMinutes: MAX_SLA_TARGET_MINUTES });
    });

    it('refuses targets that miss a priority', () => {
      const withoutLow = { URGENT: DEFAULT_CUSTOMER_SLA_TARGETS.URGENT, HIGH: DEFAULT_CUSTOMER_SLA_TARGETS.HIGH, NORMAL: DEFAULT_CUSTOMER_SLA_TARGETS.NORMAL };
      const refused = expectErr(product().configureSla(settings({ customerTargets: withoutLow as typeof DEFAULT_CUSTOMER_SLA_TARGETS }), ctx), InvalidSlaSettingsError);
      expect([refused.field, refused.reason]).toEqual(['customerTargets', 'INVALID_TARGET']);
    });

    it('refuses a default level target that is not a positive whole minute', () => {
      const refused = expectErr(product().configureSla(settings({ defaultLevelTargets: { ...DEFAULT_LEVEL_SLA_TARGETS, NORMAL: { takeMinutes: 0, resolveMinutes: 10 } } }), ctx), InvalidSlaSettingsError);
      expect([refused.field, refused.reason]).toEqual(['defaultLevelTargets', 'INVALID_TARGET']);
    });

    it.each([
      ['the help desk level', [{ level: 1, targets: DEFAULT_LEVEL_SLA_TARGETS }], 'INVALID_LEVEL'],
      ['a level that is not whole', [{ level: 2.5, targets: DEFAULT_LEVEL_SLA_TARGETS }], 'INVALID_LEVEL'],
      ['one level twice', [{ level: 2, targets: DEFAULT_LEVEL_SLA_TARGETS }, { level: 2, targets: DEFAULT_LEVEL_SLA_TARGETS }], 'DUPLICATE_LEVEL'],
      ['a row with an invalid target', [{ level: 2, targets: { ...DEFAULT_LEVEL_SLA_TARGETS, URGENT: { takeMinutes: 30, resolveMinutes: -1 } } }], 'INVALID_TARGET'],
      ['more rows than levels a product can use', Array.from({ length: MAX_LEVEL_TARGET_ROWS + 1 }, (_, i) => ({ level: i + 2, targets: DEFAULT_LEVEL_SLA_TARGETS })), 'TOO_MANY_LEVELS'],
    ])('refuses level targets with %s', (_, levelTargets, reason) => {
      const refused = expectErr(product().configureSla(settings({ levelTargets }), ctx), InvalidSlaSettingsError);
      expect([refused.field, refused.reason]).toEqual(['levelTargets', reason]);
    });
  });

  describe('what the clocks read', () => {
    const level3 = { ...DEFAULT_LEVEL_SLA_TARGETS, HIGH: { takeMinutes: 60, resolveMinutes: 300 } };
    const configured = (): ProductSlaSettings => {
      const p = product();
      expectOk(p.configureSla(settings({ levelTargets: [{ level: 3, targets: level3 }] }), ctx));
      return p.sla;
    };

    it('applies a level row to its level, the default to every other level from 2, and nothing to the help desk', () => {
      expect(levelTargetsAt(configured(), 3)).toEqual(level3);
      expect(levelTargetsAt(configured(), 2)).toEqual(DEFAULT_LEVEL_SLA_TARGETS);
      expect(levelTargetsAt(configured(), 7)).toEqual(DEFAULT_LEVEL_SLA_TARGETS);
      expect(levelTargetsAt(configured(), 1)).toBeUndefined();
      for (const level of [0, -2, 2.5, Number.NaN]) expect(levelTargetsAt(configured(), level), `level ${level}`).toBeUndefined();
    });

    it('rebuilds the business calendar from what is stored', () => {
      const calendar = calendarOf(configured());
      expect(calendar).toBeInstanceOf(BusinessCalendar);
      expect([calendar.timeZone, calendar.weeklySchedule, calendar.holidays]).toEqual(['America/Santiago', DEFAULT_WEEK, []]);
    });
  });

  // ADR-0059 §1, §3: only tickets created while the SLA is on get clocks (enabledAt), and a new calendar applies to the time still to run (the one it replaced
  // counts the time before the change).
  describe('when it was enabled and which calendar it replaced (ADR-0059)', () => {
    const at = (iso: string) => ({ ...ctx, now: new Date(iso) });
    const created = () => {
      const p = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, at('2026-10-01T12:00:00Z')));
      p.acknowledgeEvents(p.peekEvents());
      return p;
    };

    it('a new product is enabled since its creation, with no calendar change', () => {
      expect(created().slaTimeline).toEqual({ enabledAt: new Date('2026-10-01T12:00:00Z'), calendarHistory: [] });
    });

    it('turning the SLA off forgets when it was enabled; turning it on again moves it to that instant; a change while on keeps it', () => {
      const p = created();
      expectOk(p.configureSla({ ...p.sla, enabled: false }, at('2026-10-02T12:00:00Z')));
      expect(p.slaTimeline.enabledAt).toBeNull();
      expectOk(p.configureSla({ ...p.sla, enabled: true }, at('2026-10-03T12:00:00Z')));
      expect(p.slaTimeline.enabledAt).toEqual(new Date('2026-10-03T12:00:00Z'));
      expectOk(p.configureSla({ ...p.sla, pauseOnHold: true }, at('2026-10-04T12:00:00Z')));
      expect(p.slaTimeline.enabledAt).toEqual(new Date('2026-10-03T12:00:00Z'));
    });

    it('a new calendar keeps the one it replaced with the instant of the change; a change of targets or flags does not touch them', () => {
      const p = created();
      const before = p.sla.calendar;
      expectOk(p.configureSla({ ...p.sla, calendar: { ...before, holidays: ['2026-10-12'] } }, at('2026-10-05T12:00:00Z')));
      expect(p.slaTimeline).toEqual({ enabledAt: new Date('2026-10-01T12:00:00Z'), calendarHistory: [{ calendar: before, until: new Date('2026-10-05T12:00:00Z') }] });
      expectOk(p.configureSla({ ...p.sla, customerTargets: { ...p.sla.customerTargets, LOW: { firstResponseMinutes: 5, resolutionMinutes: 10 } } }, at('2026-10-06T12:00:00Z')));
      expect(p.slaTimeline.calendarHistory).toHaveLength(1);
      expect(p.toSnapshot().slaTimeline).toEqual(p.slaTimeline);
    });

    it('keeps every calendar a change replaced, oldest first, up to the last MAX_CALENDAR_HISTORY changes', () => {
      const p = created();
      const first = p.sla.calendar;
      expectOk(p.configureSla({ ...p.sla, calendar: { ...first, holidays: ['2026-10-12'] } }, at('2026-10-05T12:00:00Z')));
      const second = p.sla.calendar;
      expectOk(p.configureSla({ ...p.sla, calendar: { ...second, timeZone: 'UTC' } }, at('2026-10-06T12:00:00Z')));
      expect(p.slaTimeline.calendarHistory).toEqual([
        { calendar: first, until: new Date('2026-10-05T12:00:00Z') },
        { calendar: second, until: new Date('2026-10-06T12:00:00Z') },
      ]);
      for (let day = 1; day <= MAX_CALENDAR_HISTORY + 3; day += 1) {
        expectOk(p.configureSla({ ...p.sla, calendar: { ...p.sla.calendar, holidays: [`2027-01-${String(day).padStart(2, '0')}`] } }, at(`2026-11-${String(day).padStart(2, '0')}T12:00:00Z`)));
      }
      expect(p.slaTimeline.calendarHistory).toHaveLength(MAX_CALENDAR_HISTORY);
      expect(p.slaTimeline.calendarHistory.at(-1)?.until).toEqual(new Date(`2026-11-${String(MAX_CALENDAR_HISTORY + 3).padStart(2, '0')}T12:00:00Z`));
    });

    it('a product stored before ADR-0058 is off, with no instant of activation', () => {
      const snapshot: Partial<ProductSnapshot> = created().toSnapshot();
      delete snapshot.sla;
      delete snapshot.slaTimeline;
      expect(Product.fromSnapshot(snapshot as Omit<ProductSnapshot, 'sla' | 'slaTimeline'>).slaTimeline).toEqual({ enabledAt: null, calendarHistory: [] });
    });
  });
});
