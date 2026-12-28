import { describe, expect, it } from 'vitest';
import type { BulletinSnapshot, BulletinStage, ComponentImpact } from '../bulletin.js';
import { daysOf, isStillTold, stateOf, worstState } from '../component-state.js';

const [LOGIN, UPLOAD] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
const told = (stage: BulletinStage, impact: ComponentImpact | null, componentId = LOGIN) => ({ components: [{ componentId, impact }], updates: [{ stage }] }) as unknown as BulletinSnapshot;

/** ADR-0173 §3: Operativo < En mantención < Con problemas < Caído, from what was told and is still open. */
describe('the state of a component', () => {
  it.each([
    ['OPERATIONAL', []],
    ['OPERATIONAL', [told('IDENTIFIED', 'DOWN', UPLOAD)]],
    ['OPERATIONAL', [told('SCHEDULED', null)]],
    ['MAINTENANCE', [told('IN_PROGRESS', null)]],
    ['MAINTENANCE', [told('IN_PROGRESS', null), told('SCHEDULED', null)]],
    ['DEGRADED', [told('MONITORING', 'DEGRADED'), told('IN_PROGRESS', null)]],
    ['DOWN', [told('IN_PROGRESS', null), told('INVESTIGATING', 'DOWN'), told('MONITORING', 'DEGRADED')]],
  ] as const)('is %s', (state, open) => {
    expect(stateOf(LOGIN, open)).toBe(state);
  });

  it('is the worst of its components for a group', () => {
    expect([worstState([]), worstState(['OPERATIONAL', 'MAINTENANCE']), worstState(['MAINTENANCE', 'DEGRADED', 'OPERATIONAL'])]).toEqual(['OPERATIONAL', 'MAINTENANCE', 'DEGRADED']);
  });
});

/** ADR-0173 §8: the bar of a public page. A quiet day is one when nothing was told, not one that anybody measured. */
describe('the last 90 days of a component', () => {
  const at = (text: string): Date => new Date(text);
  const NOW = at('2026-12-27T15:00:00Z');
  /** An incident with an impact, or a maintenance without one, that began and ended then: `null`, it never did. */
  const lived = (from: string | null, to: string | null, impact: ComponentImpact | null = 'DOWN', componentId = LOGIN) =>
    ({
      components: [{ componentId, impact }], startedAt: impact === null || from === null ? null : at(from), closedAt: to === null ? null : at(to),
      updates: [{ stage: 'SCHEDULED', at: at('2026-09-01T12:00:00Z') }, ...(impact === null && from !== null ? [{ stage: 'IN_PROGRESS', at: at(from) }] : [])],
    }) as unknown as BulletinSnapshot;
  /** The days that are not quiet, by how many ago they were. */
  const marked = (bulletins: readonly BulletinSnapshot[], timeZone = 'America/Santiago', now = NOW) =>
    Object.fromEntries(daysOf(LOGIN, bulletins, { timeZone, now }).flatMap((state, index) => (state === 'OPERATIONAL' ? [] : [[89 - index, state]])));

  it('are 90, all of them quiet while nothing was told', () => {
    expect(daysOf(LOGIN, [], { timeZone: 'UTC', now: NOW })).toEqual(Array.from({ length: 90 }, () => 'OPERATIONAL'));
  });

  it.each([
    ['the day of an incident', [lived('2026-12-18T12:20:00Z', '2026-12-18T14:25:00Z', 'DEGRADED')], { 9: 'DEGRADED' }],
    ['every day that it lasted', [lived('2026-12-20T12:00:00Z', '2026-12-22T12:00:00Z')], { 5: 'DOWN', 6: 'DOWN', 7: 'DOWN' }],
    ['until today, one that is still open', [lived('2026-12-25T12:00:00Z', null)], { 0: 'DOWN', 1: 'DOWN', 2: 'DOWN' }],
    ['not the day that began when it ended', [lived('2026-12-20T12:00:00Z', '2026-12-21T03:00:00Z')], { 7: 'DOWN' }],
    ['one that ended as it began', [lived('2026-12-20T03:00:00Z', '2026-12-20T03:00:00Z')], { 7: 'DOWN' }],
    ['a maintenance, since it really began', [lived('2026-12-05T13:00:00Z', '2026-12-05T14:30:00Z', null)], { 22: 'MAINTENANCE' }],
    ['no maintenance that never began', [lived(null, '2026-12-05T14:30:00Z', null), lived(null, null, null)], {}],
    ['nothing of another component', [lived('2026-12-20T12:00:00Z', null, 'DOWN', UPLOAD)], {}],
    ['from the first one, what began before', [lived('2026-09-01T12:00:00Z', '2026-09-30T12:00:00Z')], { 88: 'DOWN', 89: 'DOWN' }],
    ['nothing that ended before', [lived('2026-09-01T12:00:00Z', '2026-09-28T12:00:00Z')], {}],
  ] as const)('mark %s', (_, bulletins, days) => {
    expect(marked(bulletins)).toEqual(days);
  });

  // The list of a page asks this of what is over: it tells a bulletin while a bar can still mark it.
  it.each([
    [true, 'what ended on the first of them', lived('2026-09-28T12:00:00Z', '2026-09-29T03:01:00Z')],
    [false, 'what ended when it began', lived('2026-09-28T12:00:00Z', '2026-09-29T03:00:00Z')],
    [true, 'what was called off on it and never began', lived(null, '2026-09-29T03:01:00Z', null)],
    [false, 'what was called off before', lived(null, '2026-09-28T12:00:00Z', null)],
  ])('go on telling, %s, %s', (still, _, bulletin) => {
    expect(isStillTold(bulletin, { timeZone: 'America/Santiago', now: NOW })).toBe(still);
  });

  it('show the worst of a day, in whatever order it was told', () => {
    const day = [lived('2026-12-20T12:00:00Z', '2026-12-20T13:00:00Z', 'DEGRADED'), lived('2026-12-20T15:00:00Z', '2026-12-20T16:00:00Z'), lived('2026-12-20T18:00:00Z', '2026-12-20T19:00:00Z', null)];
    expect([marked(day), marked([...day].reverse())]).toEqual([{ 7: 'DOWN' }, { 7: 'DOWN' }]);
  });

  it('begin and end at the midnight of the zone, also where the clock changed in between', () => {
    const night = [lived('2026-12-26T01:30:00Z', '2026-12-26T02:00:00Z')];
    expect([marked(night, 'America/Santiago'), marked(night, 'UTC')]).toEqual([{ 2: 'DOWN' }, { 1: 'DOWN' }]);
    // New York went back an hour on the 1st of November: its 23:30 was one hour of UTC the night before, and the next one that night.
    const nights = [lived('2026-11-01T03:30:00Z', '2026-11-01T03:40:00Z'), lived('2026-11-02T04:30:00Z', '2026-11-02T04:40:00Z', 'DEGRADED')];
    expect(marked(nights, 'America/New_York', at('2026-12-28T04:30:00Z'))).toEqual({ 57: 'DOWN', 56: 'DEGRADED' });
  });
});
