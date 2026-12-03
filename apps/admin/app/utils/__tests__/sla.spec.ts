import { describe, expect, it, vi } from 'vitest';
import type { ProductSla } from '@tasuke/sdk';
import { SLA_VALIDATION_PROBLEM_BODY } from '../../../server/__tests__/support/sla-validation-problem';
import { addHoliday, durationOf, minutesOf, nextInterval, nextLevel, saveSla, slaForm, slaRefusal, slaRequest, targetsForm, targetsRequest } from '../sla';

const refusal = (code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(code), { statusCode: 422, data: { data: { code, ...extra } } });

const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const SLA: ProductSla = {
  enabled: false,
  pauseOnHold: false,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: [],
  calendar: {
    timeZone: 'America/Santiago',
    weeklySchedule: {
      MONDAY: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }],
      TUESDAY: [{ start: '09:00', end: '18:00' }],
      WEDNESDAY: [{ start: '09:00', end: '18:00' }],
      THURSDAY: [{ start: '09:00', end: '18:00' }],
      FRIDAY: [{ start: '09:00', end: '18:00' }],
      SATURDAY: [],
      SUNDAY: [],
    },
    holidays: ['2026-12-25'],
  },
  customerTargets: {
    URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
    NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
    LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
  },
  defaultLevelTargets: { URGENT: level(30, 240), HIGH: level(120, 540), NORMAL: level(240, 1080), LOW: level(540, 2160) },
  levelTargets: [{ level: 3, targets: { URGENT: level(15, 120), HIGH: level(60, 300), NORMAL: level(120, 600), LOW: level(240, 1200) } }],
};

describe('a target in business time', () => {
  it.each([
    [60, { hours: '1', minutes: '0' }],
    [90, { hours: '1', minutes: '30' }],
    [45, { hours: '0', minutes: '45' }],
    [525_600, { hours: '8760', minutes: '0' }],
  ])('%i minutes are shown as %j', (minutes, shown) => {
    expect(durationOf(minutes)).toEqual(shown);
  });

  it.each([
    [{ hours: '1', minutes: '30' }, 90],
    [{ hours: ' 2 ', minutes: '' }, 120],
    [{ hours: '', minutes: '45' }, 45],
    [{ hours: '8760', minutes: '0' }, 525_600],
  ])('%j travels as %i whole minutes', (typed, minutes) => {
    expect(minutesOf(typed)).toBe(minutes);
  });

  it.each([
    ['nothing', { hours: '', minutes: '' }],
    ['zero', { hours: '0', minutes: '0' }],
    ['a fraction of an hour', { hours: '1.5', minutes: '0' }],
    ['a negative number', { hours: '-1', minutes: '0' }],
    ['sixty minutes', { hours: '1', minutes: '60' }],
    ['more than a year', { hours: '8760', minutes: '1' }],
    ['words', { hours: 'dos', minutes: '0' }],
  ])('refuses %s', (_label, typed) => {
    expect(minutesOf(typed)).toBeUndefined();
  });
});

describe('the SLA form of a product', () => {
  it('turns what the API reads into the form and back into the same request', () => {
    const form = slaForm(SLA);
    expect(form.customerTargets.URGENT.firstResponse).toEqual({ hours: '1', minutes: '0' });
    expect(form.defaultLevelTargets.URGENT.take).toEqual({ hours: '0', minutes: '30' });
    expect(form.levelTargets[0]?.level).toBe('3');
    expect(slaRequest(form)).toEqual({ ok: true, request: SLA });
  });

  it('copies the API answer, so editing the form never changes what was read', () => {
    const form = slaForm(SLA);
    form.calendar.weeklySchedule.MONDAY.push({ start: '19:00', end: '20:00' });
    form.calendar.holidays.push('2027-01-01');
    expect(SLA.calendar.weeklySchedule.MONDAY).toHaveLength(2);
    expect(SLA.calendar.holidays).toEqual(['2026-12-25']);
  });

  it('sends every weekday, a closed one as an empty list, and 24:00 as the end of a day', () => {
    const form = slaForm(SLA);
    form.calendar.weeklySchedule.SATURDAY.push({ start: '10:00', end: '24:00' });
    const result = slaRequest(form);
    expect(result.ok && result.request.calendar.weeklySchedule).toMatchObject({ SATURDAY: [{ start: '10:00', end: '24:00' }], SUNDAY: [] });
  });

  it('names each target that is not a whole number of minutes, and its section, without sending anything', () => {
    const form = slaForm(SLA);
    form.customerTargets.HIGH.resolution = { hours: '', minutes: '' };
    form.levelTargets[0]!.targets.LOW.take = { hours: '1', minutes: '75' };
    const result = slaRequest(form);
    expect(result).toEqual({
      ok: false,
      errors: {
        'customerTargets.HIGH.resolution': 'config.sla.durationInvalid',
        'levelTargets.0.LOW.take': 'config.sla.durationInvalid',
      },
    });
  });

  it('names a time that is not HH:MM on its weekday, and a level below 2 on its row', () => {
    const form = slaForm(SLA);
    form.calendar.weeklySchedule.TUESDAY[0]!.end = '6pm';
    form.levelTargets[0]!.level = '1';
    const result = slaRequest(form);
    expect(result).toEqual({ ok: false, errors: { 'weeklySchedule.TUESDAY': 'config.sla.timeInvalid', 'levelTargets.0.level': 'config.sla.levelInvalid' } });
  });

  it('keeps the first-response switch as the API read it when it saves (ADR-0135 §1)', () => {
    for (const measureFirstResponse of [true, false]) {
      const result = slaRequest(slaForm({ ...SLA, measureFirstResponse }));
      expect(result.ok && result.request.measureFirstResponse).toBe(measureFirstResponse);
    }
  });

  it('keeps the teams that do not measure the time to take as the API read them when it saves (ADR-0136 §5)', () => {
    const teams = ['0190a1b2-0000-7000-8000-000000000002', '0190a1b2-0000-7000-8000-000000000001'];
    const form = slaForm({ ...SLA, unmeasuredTakeTeamIds: teams });
    const result = slaRequest(form);
    expect(result.ok && result.request.unmeasuredTakeTeamIds).toEqual(teams);
    form.unmeasuredTakeTeamIds.pop(); // the form owns its copy: editing it never changes what the API read
    expect(teams).toHaveLength(2);
  });

  it('asks for a time zone', () => {
    const form = slaForm(SLA);
    form.calendar.timeZone = '';
    expect(slaRequest(form)).toEqual({ ok: false, errors: { timeZone: 'config.sla.timeZoneRequired' } });
  });
});

describe('the targets of a policy (ADR-0060)', () => {
  const targets = { customerTargets: SLA.customerTargets, defaultLevelTargets: SLA.defaultLevelTargets, levelTargets: SLA.levelTargets };

  it('turns the targets the API reads into fields and back into the same targets', () => {
    const form = targetsForm(targets);
    expect(form.customerTargets.URGENT.firstResponse).toEqual({ hours: '1', minutes: '0' });
    expect(form.levelTargets).toEqual([expect.objectContaining({ level: '3' })]);
    expect(targetsRequest(form)).toEqual({ ok: true, targets });
  });

  it('names each target that is not whole minutes and each level below 2, sending nothing', () => {
    const form = targetsForm(targets);
    form.customerTargets.HIGH.resolution = { hours: '', minutes: '' };
    form.levelTargets[0]!.level = '1';
    expect(targetsRequest(form)).toEqual({ ok: false, errors: { 'customerTargets.HIGH.resolution': 'config.sla.durationInvalid', 'levelTargets.0.level': 'config.sla.levelInvalid' } });
  });

  it('builds the same targets the whole SLA form sends', () => {
    const result = slaRequest(slaForm(SLA));
    expect(result.ok && { customerTargets: result.request.customerTargets, defaultLevelTargets: result.request.defaultLevelTargets, levelTargets: result.request.levelTargets }).toEqual(targets);
  });
});

describe('a new opening interval of a weekday', () => {
  const interval = (start: string, end: string) => ({ start, end });

  it('starts a closed day at the usual hours', () => {
    expect(nextInterval([])).toEqual(interval('09:00', '18:00'));
  });

  it.each([
    ['an hour after the latest end, for an hour', [interval('09:00', '13:00')], interval('14:00', '15:00')],
    ['after the latest end even when the intervals are not in order', [interval('14:00', '18:00'), interval('09:00', '13:00')], interval('19:00', '20:00')],
    ['up to midnight when the hour after would pass it', [interval('09:00', '22:30')], interval('23:30', '24:00')],
    ['right at the end when there is less than an hour left', [interval('09:00', '23:30')], interval('23:30', '24:00')],
    ['right at the end of 23:00, until midnight', [interval('09:00', '23:00')], interval('23:00', '24:00')],
  ])('proposes %s', (_label, intervals, proposed) => {
    expect(nextInterval(intervals)).toEqual(proposed);
  });

  it('proposes nothing when the day already runs until 24:00', () => {
    expect(nextInterval([interval('09:00', '24:00')])).toBeUndefined();
    expect(nextInterval([interval('00:00', '24:00')])).toBeUndefined();
  });

  it('never proposes an empty interval nor one that starts at 24:00', () => {
    for (let end = 1; end < 24 * 60; end += 7) {
      const hhmm = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
      const proposed = nextInterval([interval('00:00', hhmm)]);
      expect(proposed).toBeDefined();
      expect(proposed!.start < proposed!.end && proposed!.start !== '24:00' && proposed!.start >= hhmm && proposed!.end <= '24:00').toBe(true);
    }
  });

  it('starts at the usual hours when no typed time can be read', () => {
    expect(nextInterval([interval('9am', '6pm')])).toEqual(interval('09:00', '18:00'));
  });
});

describe('the rows of level targets', () => {
  it('suggests the level after the highest one, from 2', () => {
    expect(nextLevel([])).toBe(2);
    expect(nextLevel([{ level: '3' }, { level: '2' }])).toBe(4);
    expect(nextLevel([{ level: '' }])).toBe(2);
  });
});

describe('the holidays', () => {
  it('are kept in order and once', () => {
    expect(addHoliday(['2026-12-25'], '2026-09-18')).toEqual(['2026-09-18', '2026-12-25']);
    expect(addHoliday(['2026-12-25'], '2026-12-25')).toEqual(['2026-12-25']);
  });

  it('take only a calendar date', () => {
    expect(addHoliday(['2026-12-25'], '')).toEqual(['2026-12-25']);
    expect(addHoliday(['2026-12-25'], '25/12/2026')).toEqual(['2026-12-25']);
  });
});

describe('a refusal of the SLA settings', () => {
  // The API names the field and the kind of problem in the `field` and `reason` members of its problem (ADR-0014); the BFF forwards them as they are.
  const SCOPED = [
    ['calendar', 'UNKNOWN_TIME_ZONE', 'timeZone'],
    ['calendar', 'OVERLAPPING_INTERVALS', 'weeklySchedule'],
    ['calendar', 'INVALID_TIME', 'weeklySchedule'],
    ['calendar', 'EMPTY_INTERVAL', 'weeklySchedule'],
    ['calendar', 'NO_OPENING_HOURS', 'weeklySchedule'],
    ['calendar', 'INVALID_HOLIDAY', 'holidays'],
    ['customerTargets', 'INVALID_TARGET', 'customerTargets'],
    ['defaultLevelTargets', 'INVALID_TARGET', 'defaultLevelTargets'],
    ['levelTargets', 'DUPLICATE_LEVEL', 'levelTargets'],
    ['levelTargets', 'INVALID_LEVEL', 'levelTargets'],
    ['levelTargets', 'TOO_MANY_LEVELS', 'levelTargets'],
    ['unmeasuredTakeTeamIds', 'INVALID_TEAM', 'unmeasuredTakeTeamIds'],
  ] as const;
  it.each(SCOPED)('field %s with reason %s is said on %s', (field, reason, section) => {
    expect(slaRefusal(refusal('INVALID_SLA_SETTINGS', { field, reason }))).toEqual({ code: 'INVALID_SLA_SETTINGS', section, problem: reason });
  });

  it('reads the members over the detail sentence', () => {
    expect(slaRefusal(refusal('INVALID_SLA_SETTINGS', { field: 'levelTargets', reason: 'DUPLICATE_LEVEL', detail: 'Invalid SLA settings: calendar (INVALID_HOLIDAY)' }))).toEqual({ code: 'INVALID_SLA_SETTINGS', section: 'levelTargets', problem: 'DUPLICATE_LEVEL' });
  });

  it.each([
    ['a field the form does not have', { field: 'escalations', reason: 'INVALID_TARGET' }],
    ['a calendar problem on targets', { field: 'customerTargets', reason: 'OVERLAPPING_INTERVALS' }],
    ['a target problem on the calendar', { field: 'calendar', reason: 'INVALID_TARGET' }],
    ['a field without a reason', { field: 'calendar' }],
  ])('with members that name %s names no section, without falling back to the detail', (_label, members) => {
    expect(slaRefusal(refusal('INVALID_SLA_SETTINGS', { ...members, detail: 'Invalid SLA settings: calendar (INVALID_HOLIDAY)' }))).toEqual({ code: 'INVALID_SLA_SETTINGS' });
  });

  // An API without the members names the field and the kind of problem only in its detail, a fixed sentence (`Invalid SLA settings: <field> (<reason>)`).
  it.each([
    ['calendar (UNKNOWN_TIME_ZONE)', 'timeZone', 'UNKNOWN_TIME_ZONE'],
    ['calendar (OVERLAPPING_INTERVALS)', 'weeklySchedule', 'OVERLAPPING_INTERVALS'],
    ['calendar (INVALID_TIME)', 'weeklySchedule', 'INVALID_TIME'],
    ['calendar (EMPTY_INTERVAL)', 'weeklySchedule', 'EMPTY_INTERVAL'],
    ['calendar (NO_OPENING_HOURS)', 'weeklySchedule', 'NO_OPENING_HOURS'],
    ['calendar (INVALID_HOLIDAY)', 'holidays', 'INVALID_HOLIDAY'],
    ['customerTargets (INVALID_TARGET)', 'customerTargets', 'INVALID_TARGET'],
    ['defaultLevelTargets (INVALID_TARGET)', 'defaultLevelTargets', 'INVALID_TARGET'],
    ['levelTargets (DUPLICATE_LEVEL)', 'levelTargets', 'DUPLICATE_LEVEL'],
    ['levelTargets (INVALID_LEVEL)', 'levelTargets', 'INVALID_LEVEL'],
    ['levelTargets (TOO_MANY_LEVELS)', 'levelTargets', 'TOO_MANY_LEVELS'],
    ['unmeasuredTakeTeamIds (INVALID_TEAM)', 'unmeasuredTakeTeamIds', 'INVALID_TEAM'],
  ])('falls back to «Invalid SLA settings: %s» without the members, said on %s', (named, section, problem) => {
    expect(slaRefusal(refusal('INVALID_SLA_SETTINGS', { detail: `Invalid SLA settings: ${named}` }))).toEqual({ code: 'INVALID_SLA_SETTINGS', section, problem });
  });

  it.each([
    ['no detail', refusal('INVALID_SLA_SETTINGS')],
    ['another sentence', refusal('INVALID_SLA_SETTINGS', { detail: 'Invalid SLA settings: calendar' })],
    ['a field the form does not have', refusal('INVALID_SLA_SETTINGS', { detail: 'Invalid SLA settings: escalations (INVALID_TARGET)' })],
    ['a calendar problem on targets', refusal('INVALID_SLA_SETTINGS', { detail: 'Invalid SLA settings: customerTargets (OVERLAPPING_INTERVALS)' })],
    ['a target problem on the calendar', refusal('INVALID_SLA_SETTINGS', { detail: 'Invalid SLA settings: calendar (INVALID_TARGET)' })],
    ['text around the sentence', refusal('INVALID_SLA_SETTINGS', { detail: 'x Invalid SLA settings: calendar (INVALID_TIME)' })],
  ])('with %s names no field: the form says it as a whole', (_label, error) => {
    expect(slaRefusal(error)).toEqual({ code: 'INVALID_SLA_SETTINGS' });
  });

  it('places a malformed value on the section of its pointer', () => {
    expect(slaRefusal(refusal('VALIDATION_FAILED', { errors: [{ pointer: '/calendar/weeklySchedule/MONDAY/0/start', detail: 'Invalid value' }] }))).toEqual({ code: 'VALIDATION_FAILED', section: 'weeklySchedule' });
    expect(slaRefusal(refusal('VALIDATION_FAILED', { errors: [{ pointer: '/levelTargets/0/level', detail: 'Invalid value' }] }))).toEqual({ code: 'VALIDATION_FAILED', section: 'levelTargets' });
    expect(slaRefusal(refusal('VALIDATION_FAILED', { errors: [{ pointer: '/surprise', detail: 'Unknown field' }] }))).toEqual({ code: 'VALIDATION_FAILED' });
  });

  it('places the VALIDATION_FAILED the BFF really sends on the section of its first pointer', () => {
    const fetchError = Object.assign(new Error('[PUT] "/api/products/p1/sla": 422'), { statusCode: 422, data: SLA_VALIDATION_PROBLEM_BODY });
    expect(slaRefusal(fetchError)).toEqual({ code: 'VALIDATION_FAILED', section: 'weeklySchedule' });
  });

  it('says any other refusal by its code', () => {
    expect(slaRefusal(refusal('PRODUCT_ADMINISTRATION_NOT_ALLOWED'))).toEqual({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(slaRefusal(new Error('offline'))).toEqual({ code: 'UNKNOWN' });
  });
});

describe('saving the SLA', () => {
  it('replaces the whole SLA of the product through the BFF', async () => {
    const api = vi.fn(() => Promise.resolve(undefined));
    await expect(saveSla(api, 'p/1', SLA)).resolves.toEqual({ ok: true });
    expect(api).toHaveBeenCalledWith('/api/products/p%2F1/sla', { method: 'PUT', body: SLA });
  });

  it('answers a refusal with the section it names, never throwing', async () => {
    const api = vi.fn(() => Promise.reject(refusal('INVALID_SLA_SETTINGS', { detail: 'Invalid SLA settings: calendar (INVALID_HOLIDAY)' })));
    await expect(saveSla(api, 'p1', SLA)).resolves.toEqual({ ok: false, code: 'INVALID_SLA_SETTINGS', section: 'holidays', problem: 'INVALID_HOLIDAY' });
  });
});
