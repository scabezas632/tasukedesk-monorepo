import { describe, expect, it } from 'vitest';
import type { TicketSla, TicketSlaClock } from '@tasuke/sdk';
import { briefSpanText, slaBadge, slaBadgeBrief, slaBadgeMoment, slaBadgeText, slaBadgeTitle, spanText, takenLateAt } from '../sla-badge';
import type { SlaBadge } from '../sla-badge';
import type { SlaTimeFormat } from '../sla-time-format';

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
const clock = (overrides: Partial<TicketSlaClock> = {}): TicketSlaClock => ({ state: 'RUNNING', standing: 'ON_TIME', dueAt: at(120), breachedAt: null, metAt: null, ...overrides });
const sla = (firstResponse: Partial<TicketSlaClock>, resolution: Partial<TicketSlaClock> = {}): TicketSla => ({ firstResponse: clock(firstResponse), resolution: clock({ dueAt: at(600), ...resolution }) });
const met = { state: 'MET', standing: 'MET', dueAt: at(-60), metAt: at(-90) } as const;

// A stand-in for the catalog: the key and its parameters, so the words of the badge are pinned without the locale.
const words = (key: string, params: Record<string, unknown> = {}): string => `${key}${Object.keys(params).length === 0 ? '' : JSON.stringify(params)}`;

describe('the SLA badge of a ticket (ADR-0058 §4)', () => {
  it('shows nothing for a ticket without clocks, or whose clocks are all met or stopped in a row', () => {
    expect(slaBadge(undefined, NOW)).toBeUndefined();
    expect(slaBadge(sla(met, met), NOW)).toBeUndefined();
    expect(slaBadge(sla({ state: 'STOPPED', standing: 'STOPPED', dueAt: null }, { state: 'STOPPED', standing: 'STOPPED', dueAt: null }), NOW)).toBeUndefined();
  });

  it('lets the running clock that is due first decide, with the time left to its due moment', () => {
    expect(slaBadge(sla({ dueAt: at(135) }, { dueAt: at(600) }), NOW)).toEqual({ tone: 'onTime', clock: 'firstResponse', at: at(135), spanMs: 135 * 60_000 });
    expect(slaBadge(sla({ dueAt: at(700) }, { dueAt: at(300) }), NOW)).toMatchObject({ tone: 'onTime', clock: 'resolution', spanMs: 300 * 60_000 });
  });

  it('puts a breached clock before one at risk, one at risk before one on time, and a paused one last', () => {
    expect(slaBadge(sla({ standing: 'AT_RISK', dueAt: at(20) }, { standing: 'BREACHED', dueAt: at(-30), breachedAt: at(-30) }), NOW)).toMatchObject({ tone: 'breached', clock: 'resolution', spanMs: 30 * 60_000 });
    expect(slaBadge(sla({ dueAt: at(10) }, { standing: 'AT_RISK', dueAt: at(40) }), NOW)).toMatchObject({ tone: 'atRisk', clock: 'resolution' });
    expect(slaBadge(sla({ state: 'PAUSED', standing: 'PAUSED', dueAt: null }, { dueAt: at(900) }), NOW)).toMatchObject({ tone: 'onTime', clock: 'resolution' });
    expect(slaBadge(sla({ state: 'PAUSED', standing: 'PAUSED', dueAt: null }, met), NOW)).toEqual({ tone: 'paused', clock: 'firstResponse' });
  });

  // The API reads the standing when the list is read; between two reads the panel does not show a running clock as "due in -3 min".
  it('reads a running clock whose due moment has passed as breached, from its due moment', () => {
    expect(slaBadge(sla({ standing: 'AT_RISK', dueAt: at(-3) }), NOW)).toMatchObject({ tone: 'breached', clock: 'firstResponse', spanMs: 3 * 60_000 });
  });

  it('shows no badge for a running clock whose due moment it cannot read, rather than a time it made up', () => {
    expect(slaBadge(sla({ dueAt: 'not-a-date' }, { state: 'STOPPED', standing: 'STOPPED', dueAt: null }), NOW)).toBeUndefined();
    expect(slaBadge(sla({ dueAt: 'not-a-date' }, { dueAt: at(90) }), NOW)).toMatchObject({ clock: 'resolution', tone: 'onTime' });
  });

  // ADR-0135 §4: a ticket without a live first-response clock (`null`) shows the resolution clock alone, as a row and as the detail.
  it('shows the resolution alone when the first-response clock is null, and nothing when the resolution has nothing to show', () => {
    const withoutFirst = (resolution: Partial<TicketSlaClock>): TicketSla => ({ firstResponse: null, resolution: clock(resolution) });
    expect(slaBadge(withoutFirst({ dueAt: at(300) }), NOW)).toEqual({ tone: 'onTime', clock: 'resolution', at: at(300), spanMs: 300 * 60_000 });
    expect(slaBadge(withoutFirst({ standing: 'BREACHED', dueAt: at(-30), breachedAt: at(-30) }), NOW, { order: ['firstResponse', 'resolution'] })).toMatchObject({ tone: 'breached', clock: 'resolution' });
    expect(slaBadge(withoutFirst({ state: 'PAUSED', standing: 'PAUSED', dueAt: null }), NOW)).toEqual({ tone: 'paused', clock: 'resolution' });
    expect(slaBadge(withoutFirst(met), NOW)).toBeUndefined();
    expect(slaBadge(withoutFirst(met), NOW, { withMet: true, order: ['firstResponse', 'resolution'] })).toEqual({ tone: 'met', clock: 'resolution', at: at(-90) });
  });

  it('shows the met clock only where it is asked for (the detail), the resolution first', () => {
    expect(slaBadge(sla(met, met), NOW, { withMet: true })).toEqual({ tone: 'met', clock: 'resolution', at: at(-90) });
    expect(slaBadge(sla(met, { state: 'STOPPED', standing: 'STOPPED', dueAt: null }), NOW, { withMet: true })).toEqual({ tone: 'met', clock: 'firstResponse', at: at(-90) });
    expect(slaBadge(sla(met), NOW, { withMet: true })).toMatchObject({ tone: 'onTime', clock: 'resolution' });
  });

  it('words the time in at most two units, rounding up what is left and down what has passed', () => {
    expect(spanText(135 * 60_000, 'up', words)).toBe('tickets.sla.span.hours{"n":2} tickets.sla.span.minutes{"n":15}');
    expect(spanText(134.2 * 60_000, 'up', words)).toBe('tickets.sla.span.hours{"n":2} tickets.sla.span.minutes{"n":15}');
    expect(spanText(20_000, 'up', words)).toBe('tickets.sla.span.minutes{"n":1}');
    expect(spanText(20_000, 'down', words)).toBe('tickets.sla.span.minutes{"n":1}');
    expect(spanText(120 * 60_000, 'up', words)).toBe('tickets.sla.span.hours{"n":2}');
    expect(spanText((3 * 24 * 60 + 4 * 60 + 59) * 60_000, 'down', words)).toBe('tickets.sla.span.days{"n":3} tickets.sla.span.hours{"n":4}');
  });

  it('says what the badge means in words, never by color alone', () => {
    const text = (badge: Parameters<typeof slaBadgeText>[0]): string => slaBadgeText(badge, words);
    expect(text({ tone: 'onTime', clock: 'firstResponse', at: at(45), spanMs: 45 * 60_000 })).toBe('tickets.sla.badge.onTime{"time":"tickets.sla.span.minutes{\\"n\\":45}"}');
    expect(text({ tone: 'atRisk', clock: 'firstResponse', at: at(45), spanMs: 45 * 60_000 })).toBe('tickets.sla.badge.atRisk{"time":"tickets.sla.span.minutes{\\"n\\":45}"}');
    expect(text({ tone: 'breached', clock: 'resolution', at: at(-45), spanMs: 45 * 60_000 })).toBe('tickets.sla.badge.breached{"time":"tickets.sla.span.minutes{\\"n\\":45}"}');
    expect(text({ tone: 'paused', clock: 'resolution' })).toBe('tickets.sla.badge.paused');
    expect(text({ tone: 'met', clock: 'resolution', at: at(-90) })).toBe('tickets.sla.badge.met');
  });

  // S8 reuses the badge for the level clocks of an escalation (ADR-0058 §6): other clock names, optional moments, and a met target that reads as a stopped clock.
  it('works on any named clocks, such as the take and resolve clocks of an escalation', () => {
    const level = { take: { state: 'STOPPED', standing: 'MET', metAt: at(-10) }, resolve: { state: 'RUNNING', standing: 'AT_RISK', dueAt: at(25) } } as const;
    expect(slaBadge(level, NOW)).toEqual({ tone: 'atRisk', clock: 'resolve', at: at(25), spanMs: 25 * 60_000 });
    const done = { take: { state: 'STOPPED', standing: 'MET', metAt: at(-10) }, resolve: { state: 'STOPPED', standing: 'MET', metAt: at(-5) } } as const;
    expect(slaBadge(done, NOW)).toBeUndefined();
    expect(slaBadge(done, NOW, { withMet: true, order: ['take', 'resolve'] })).toEqual({ tone: 'met', clock: 'resolve', at: at(-5) });
  });
  // ADR-0136 §4: an escalation whose take is missing or suspended has `take: null`: the badge reads the time to resolve, and nothing says it was taken late.
  it('shows the time to resolve alone when the take of an escalation is null, and says no late take', () => {
    const level = { take: null, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: at(25) } } as const;
    expect(slaBadge(level, NOW, { order: ['take', 'resolve'] })).toEqual({ tone: 'onTime', clock: 'resolve', at: at(25), spanMs: 25 * 60_000 });
    expect(slaBadge({ take: null, resolve: { state: 'STOPPED', standing: 'MET', metAt: at(-5) } }, NOW, { withMet: true, order: ['take', 'resolve'] })).toEqual({ tone: 'met', clock: 'resolve', at: at(-5) });
    expect(takenLateAt(level)).toBeUndefined();
    expect(takenLateAt({ take: { state: 'STOPPED', standing: 'BREACHED', breachedAt: at(-30) } })).toBe(at(-30)); // a take met late still says so, as before
  });
});


// ADR-0139: the agent chooses how the badge writes the due moment; the moment is a stand-in here, its real shape (DD-MM-YYYY HH:mm) is the format's.
describe('the SLA time in the format the agent chose (ADR-0139)', () => {
  const moment = (iso: string): string => `<${iso}>`;
  const text = (badge: SlaBadge<string>, format: SlaTimeFormat): string => slaBadgeText(badge, words, { format, formatMoment: moment });
  const title = (badge: SlaBadge<string>, format: SlaTimeFormat): string => slaBadgeTitle(badge, words, moment, undefined, format);
  const soon = { tone: 'onTime', clock: 'firstResponse', at: at(45), spanMs: 45 * 60_000 } as const;
  const later = { tone: 'atRisk', clock: 'resolution', at: at(1500), spanMs: 1500 * 60_000 } as const;
  const lateLong = { tone: 'breached', clock: 'resolution', at: at(-1440), spanMs: 1440 * 60_000 } as const;
  const lateShort = { tone: 'breached', clock: 'resolution', at: at(-45), spanMs: 45 * 60_000 } as const;
  const span45 = 'tickets.sla.span.minutes{\\"n\\":45}';

  it('keeps the time left by default and with «relative», as before', () => {
    expect(slaBadgeText(soon, words)).toBe(`tickets.sla.badge.onTime{"time":"${span45}"}`);
    expect(text(soon, 'relative')).toBe(`tickets.sla.badge.onTime{"time":"${span45}"}`);
    expect(title(soon, 'relative')).toBe(`tickets.sla.title.onTime{"clock":"tickets.sla.clock.firstResponse","at":"<${at(45)}>"}`);
  });

  it('writes the due moment with «dateTime», for every tone that has one, and puts the time left in the title', () => {
    expect(text(soon, 'dateTime')).toBe(`tickets.sla.badgeAt.onTime{"at":"<${at(45)}>"}`);
    expect(text(later, 'dateTime')).toBe(`tickets.sla.badgeAt.atRisk{"at":"<${at(1500)}>"}`);
    expect(text(lateShort, 'dateTime')).toBe(`tickets.sla.badgeAt.breached{"at":"<${at(-45)}>"}`);
    expect(title(soon, 'dateTime')).toBe(`tickets.sla.titleSpan.onTime{"clock":"tickets.sla.clock.firstResponse","time":"${span45}"}`);
    expect(title(lateShort, 'dateTime')).toBe(`tickets.sla.titleSpan.breached{"clock":"tickets.sla.clock.resolution","time":"${span45}"}`);
  });

  it('writes the time left under 24 h and the due moment from 24 h on with «auto», before and after the due moment', () => {
    expect(text(soon, 'auto')).toBe(`tickets.sla.badge.onTime{"time":"${span45}"}`);
    expect(text(lateShort, 'auto')).toBe(`tickets.sla.badge.breached{"time":"${span45}"}`);
    expect(text(later, 'auto')).toBe(`tickets.sla.badgeAt.atRisk{"at":"<${at(1500)}>"}`);
    expect(text(lateLong, 'auto')).toBe(`tickets.sla.badgeAt.breached{"at":"<${at(-1440)}>"}`);
    expect(text({ ...soon, at: at(1439), spanMs: 1439 * 60_000 }, 'auto')).toMatch(/^tickets\.sla\.badge\.onTime/);
    expect(title(soon, 'auto')).toMatch(/^tickets\.sla\.title\.onTime/);
    expect(title(later, 'auto')).toMatch(/^tickets\.sla\.titleSpan\.atRisk/);
  });

  it('writes the time left and the due moment together with «both», and keeps the title of the moment', () => {
    expect(text(soon, 'both')).toBe(words('tickets.sla.withMoment', { text: words('tickets.sla.badge.onTime', { time: words('tickets.sla.span.minutes', { n: 45 }) }), at: `<${at(45)}>` }));
    expect(title(soon, 'both')).toMatch(/^tickets\.sla\.title\.onTime/);
  });

  it('leaves a paused or met badge, and a late take without a span, as they were in every format', () => {
    for (const format of ['relative', 'dateTime', 'auto', 'both'] as const) {
      expect(text({ tone: 'paused', clock: 'resolution' }, format)).toBe('tickets.sla.badge.paused');
      expect(text({ tone: 'met', clock: 'resolution', at: at(-90) }, format)).toBe('tickets.sla.badge.met');
      expect(title({ tone: 'met', clock: 'resolution', at: at(-90) }, format)).toMatch(/^tickets\.sla\.title\.met/);
      expect(title({ tone: 'breached', clock: 'take', at: at(-90) }, format)).toMatch(/^tickets\.sla\.title\.breached/);
    }
  });

  // ADR-0159 §3: where the ticket has a column for its SLA, the badge says the time and the line under it the moment.
  it('writes a brief badge at risk by when it is due, and never the moment and the time left in one line', () => {
    const display = (format: SlaTimeFormat) => ({ format, formatMoment: (iso: string) => `<${iso}>` });
    const risk: SlaBadge = { ...soon, tone: 'atRisk' };
    expect(slaBadgeBrief(risk, words, display('relative'))).toBe(text(soon, 'relative'));
    expect(slaBadgeBrief(risk, words, display('dateTime'))).toBe(text(soon, 'dateTime'));
    expect(slaBadgeBrief(risk, words, display('both'))).toBe(text(soon, 'relative'));
    expect(slaBadgeMoment(risk, display('both'))).toBe(`<${at(45)}>`);
    for (const format of ['relative', 'dateTime', 'auto'] as const) expect(slaBadgeMoment(risk, display(format))).toBeUndefined();
    expect(slaBadgeMoment({ tone: 'paused', clock: 'resolution' }, display('both'))).toBeUndefined();
  });

  it.each([
    [45, '45 min'],
    [135, '2 h 15 min'],
    [599, '9 h 59 min'],
    [600, '10 h'],
    [1439, '23 h'],
    [1680, '1 d 4 h'],
    [2 * 1440, '2 d'],
    [12 * 1440 + 23 * 60, '12 d'],
  ])('writes %i minutes in a brief badge as «%s»', (minutes, words_) => {
    const units: Record<string, string> = { days: 'd', hours: 'h', minutes: 'min' };
    expect(briefSpanText(minutes * 60_000, 'down', (key, params) => `${String(params?.['n'])} ${units[key.split('.').at(-1)!]}`)).toBe(words_);
  });
});
