// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mount } from '@vue/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import type { EscalationSla, EscalationSlaClock, TicketSla, TicketSlaClock } from '@tasuke/sdk';
import { setDisplayTimeZone } from '../../../utils/format';
import { setSlaTimeFormat } from '../../../utils/sla-time-format';
import SlaBadge from '../SlaBadge.vue';

// The absolute due moment of the title is written in the viewer's zone: the spec pins one.
const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'UTC';
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
const clock = (overrides: Partial<TicketSlaClock> = {}): TicketSlaClock => ({ state: 'RUNNING', standing: 'ON_TIME', dueAt: at(600), breachedAt: null, metAt: null, ...overrides });
const sla = (firstResponse: Partial<TicketSlaClock>, resolution: Partial<TicketSlaClock> = {}): TicketSla => ({ firstResponse: clock(firstResponse), resolution: clock(resolution) });
const met = { state: 'MET', standing: 'MET', dueAt: at(-60), metAt: at(-90) } as const;
const badge = (value: TicketSla | undefined, props: Record<string, unknown> = {}) => mount(SlaBadge, { props: { sla: value, now: NOW, ...props } });

describe('the SLA badge', () => {
  it('says how long is left to the clock due first, with the clock and its due moment as the title', () => {
    const wrapper = badge(sla({ dueAt: at(135) }));
    const root = wrapper.get('[data-part="sla-badge"]');
    expect(root.get('[data-part="sla-text"]').text()).toBe('Vence en 2 h 15 min');
    expect(root.attributes('data-tone')).toBe('onTime');
    expect(root.attributes('title')).toBe('Primera respuesta · vence el 15 oct 2026, 14:15');
    // The clock is words for a screen reader too: a title is not read everywhere.
    expect(root.get('.sr-only').text()).toBe('Primera respuesta:');
  });

  // ADR-0135 §4: a ticket without a live first-response clock shows the resolution clock alone.
  it('reads the resolution alone when the first-response clock is null', () => {
    const wrapper = badge({ firstResponse: null, resolution: clock({ dueAt: at(135) }) });
    expect(wrapper.get('[data-part="sla-text"]').text()).toBe('Vence en 2 h 15 min');
    expect(wrapper.get('.sr-only').text()).toBe('Resolución:');
    expect(badge({ firstResponse: null, resolution: clock(met) }).find('[data-part="sla-badge"]').exists()).toBe(false);
  });

  it('words a clock at risk, a breached one and a paused one, never by color alone', () => {
    expect(badge(sla({ standing: 'AT_RISK', dueAt: at(40) })).get('[data-part="sla-text"]').text()).toBe('En riesgo · vence en 40 min');
    const breached = badge(sla({ standing: 'BREACHED', dueAt: at(-75), breachedAt: at(-75) }));
    expect(breached.get('[data-part="sla-text"]').text()).toBe('Vencido hace 1 h 15 min');
    expect(breached.get('[data-part="sla-badge"]').attributes('title')).toBe('Primera respuesta · venció el 15 oct 2026, 10:45');
    const paused = badge(sla({ state: 'PAUSED', standing: 'PAUSED', dueAt: null }, met));
    expect(paused.get('[data-part="sla-text"]').text()).toBe('En pausa');
    expect(paused.get('[data-part="sla-badge"]').attributes('title')).toBe('Primera respuesta · en pausa');
  });

  it('follows the time it is given: a later now reads less time left', async () => {
    const wrapper = badge(sla({ dueAt: at(135) }));
    await wrapper.setProps({ now: NOW + 30 * 60_000 });
    expect(wrapper.get('[data-part="sla-text"]').text()).toBe('Vence en 1 h 45 min');
  });

  it('shows nothing without clocks, and a met target only where it is asked for', () => {
    expect(badge(undefined).find('[data-part="sla-badge"]').exists()).toBe(false);
    expect(badge(sla(met, met)).find('[data-part="sla-badge"]').exists()).toBe(false);
    const detail = badge(sla(met, met), { withMet: true });
    expect(detail.get('[data-part="sla-text"]').text()).toBe('Cumplido');
    expect(detail.get('[data-part="sla-badge"]').attributes('title')).toBe('Resolución · cumplida el 15 oct 2026, 10:30');
  });

  it('carries a clock hidden from assistive technology only at risk and breached, so urgency never rests on color', () => {
    const urgent = [badge(sla({ standing: 'AT_RISK', dueAt: at(40) })), badge(sla({ standing: 'BREACHED', dueAt: at(-75), breachedAt: at(-75) }))];
    for (const wrapper of urgent) expect(wrapper.get('[data-part="sla-badge"] svg').attributes('aria-hidden')).toBe('true');
    const calm = [badge(sla({ dueAt: at(135) })), badge(sla({ state: 'PAUSED', standing: 'PAUSED', dueAt: null }, met)), badge(sla(met, met), { withMet: true })];
    for (const wrapper of calm) expect(wrapper.find('svg').exists()).toBe(false);
  });

  // DESIGN.md, The Tape-Is-Priority Rule: the badge sits beside the tape, so it never borrows a color of the tape.
  describe('its colors', () => {
    const style = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../SlaBadge.vue'), 'utf8').split('<style')[1] ?? '';
    const rule = (selector: string): string => style.split(`${selector} {`)[1]?.split('}')[0] ?? '';

    it('uses no color of the priority tape', () => {
      expect(style).not.toBe('');
      expect(style).not.toContain('--triage-');
    });

    it('paints a clock at risk as a warning, in the normal ink', () => {
      expect(rule('.sla--atRisk')).toContain('background: var(--color-warning-bg);');
      expect(rule('.sla--atRisk')).toContain('border-color: var(--color-warning-line);');
      expect(rule('.sla--atRisk')).toContain('color: var(--color-ink);');
    });

    it('paints a breached clock as an error with a 2 px edge, heavier, in the normal ink', () => {
      expect(rule('.sla--breached')).toContain('background: var(--color-error-bg);');
      expect(rule('.sla--breached')).toContain('border-color: var(--color-error-line);');
      expect(rule('.sla--breached')).toContain('border-width: 2px;');
      expect(rule('.sla--breached')).toContain('font-weight: 800;');
      expect(rule('.sla--breached')).toContain('color: var(--color-ink);');
    });
  });

  // ADR-0058 §6: an escalation has two level clocks, to take it and to resolve it, worded by the same rule; the take clock is the first target.
  describe('of an escalation', () => {
    const running = (overrides: Partial<EscalationSlaClock> = {}): EscalationSlaClock => ({ state: 'RUNNING', standing: 'ON_TIME', dueAt: at(600), ...overrides });
    /** A level clock that stopped when its target was met: it has no due moment any more (and no state MET: the standing says it). */
    const metAt = (minutes: number): EscalationSlaClock => ({ state: 'STOPPED', standing: 'MET', metAt: at(minutes) });
    const level = (take: EscalationSlaClock, resolve: EscalationSlaClock = running()): EscalationSla => ({ take, resolve });
    const levelBadge = (value: EscalationSla | null, props: Record<string, unknown> = {}) => mount(SlaBadge, { props: { sla: value, now: NOW, ...props } });

    it('names the clock to take it or to resolve it, with the most urgent one in words', () => {
      const atRisk = levelBadge(level(running({ standing: 'AT_RISK', dueAt: at(40) })));
      expect(atRisk.get('[data-part="sla-text"]').text()).toBe('En riesgo · vence en 40 min');
      expect(atRisk.get('.sr-only').text()).toBe('Tomar:');
      expect(atRisk.get('[data-part="sla-badge"]').attributes('title')).toBe('Tomar · en riesgo, vence el 15 oct 2026, 12:40');
      const breached = levelBadge(level(metAt(-300), running({ standing: 'BREACHED', dueAt: at(-30), breachedAt: at(-30) })));
      expect(breached.get('[data-part="sla-text"]').text()).toBe('Vencido hace 30 min');
      expect(breached.get('.sr-only').text()).toBe('Resolver:');
    });

    it('shows nothing without clocks, and a met level target only where it is asked for', () => {
      expect(levelBadge(null).find('[data-part="sla-badge"]').exists()).toBe(false);
      const done = level(metAt(-300), metAt(-90));
      expect(levelBadge(done).find('[data-part="sla-badge"]').exists()).toBe(false);
      const detail = levelBadge(done, { withMet: true });
      expect(detail.get('[data-part="sla-text"]').text()).toBe('Cumplido');
      // The title of a level clock agrees with «plazo», not with the ticket's «primera respuesta» or «resolución».
      expect(detail.get('[data-part="sla-badge"]').attributes('title')).toBe('Resolver · cumplido el 15 oct 2026, 10:30');
    });
  });
});

// ADR-0139: the badge writes its time in the format the agent chose, in the agent's zone, and its title gives the other one.
describe('the SLA badge in the agent’s format (ADR-0139)', () => {
  beforeEach(() => setDisplayTimeZone('America/Santiago'));
  afterEach(() => {
    setDisplayTimeZone(null);
    setSlaTimeFormat(undefined);
  });

  const resolutionDue = (overrides: Partial<TicketSlaClock>): TicketSla => ({ firstResponse: null, resolution: clock(overrides) });
  const inThreeDays = resolutionDue({ dueAt: at(3 * 1440 + 4 * 60) }); // 18-10-2026 16:00 UTC, 13:00 in Santiago
  const breachedAnHourAgo = resolutionDue({ standing: 'BREACHED', dueAt: at(-60), breachedAt: at(-60) }); // 15-10-2026 08:00 in Santiago
  const textOf = (wrapper: ReturnType<typeof badge>): string => wrapper.get('[data-part="sla-text"]').text();
  const titleOf = (wrapper: ReturnType<typeof badge>): string | undefined => wrapper.get('[data-part="sla-badge"]').attributes('title');

  it('writes the time left by default, with the moment in the title', () => {
    const wrapper = badge(inThreeDays);
    expect(textOf(wrapper)).toBe('Vence en 3 d 4 h');
    expect(titleOf(wrapper)).toBe('Resolución · vence el 18 oct 2026, 13:00');
  });

  it('writes the due moment as DD-MM-YYYY HH:mm in the agent’s zone with «dateTime», with the time left in the title', () => {
    setSlaTimeFormat('dateTime');
    const wrapper = badge(inThreeDays);
    expect(textOf(wrapper)).toBe('Vence el 18-10-2026 13:00');
    expect(titleOf(wrapper)).toBe('Resolución · vence en 3 d 4 h');
    expect(textOf(badge(breachedAnHourAgo))).toBe('Venció el 15-10-2026 08:00');
  });

  it('writes the time left under 24 h and the moment beyond with «auto»', () => {
    setSlaTimeFormat('auto');
    expect(textOf(badge(inThreeDays))).toBe('Vence el 18-10-2026 13:00');
    expect(textOf(badge(breachedAnHourAgo))).toBe('Vencido hace 1 h');
  });

  it('writes both with «both»', () => {
    setSlaTimeFormat('both');
    expect(textOf(badge(inThreeDays))).toBe('Vence en 3 d 4 h · 18-10-2026 13:00');
  });

  it('follows a change of the format at once, without being mounted again', async () => {
    const wrapper = badge(inThreeDays);
    setSlaTimeFormat('dateTime');
    await nextTick();
    expect(textOf(wrapper)).toBe('Vence el 18-10-2026 13:00');
  });
});

// ADR-0159 §3, §4: in a column (or the foot of a card) that is only about the SLA.
describe('the brief SLA badge of the inbox', () => {
  const inThreeDays = sla({ ...met }, { dueAt: at(3 * 1440 + 235) });

  it('names its clock under it only when asked to, away from assistive technology, which already hears it in the badge', () => {
    const wrapper = badge(inThreeDays, { brief: true, withClock: true });
    expect(wrapper.get('[data-part="sla-clock"]').text()).toBe('Resolución');
    expect(wrapper.get('[data-part="sla-clock"]').attributes('aria-hidden')).toBe('true');
    expect(badge(inThreeDays).find('[data-part="sla-clock"]').exists()).toBe(false);
    expect(badge(undefined, { withClock: true }).find('[data-part="sla-clock"]').exists()).toBe(false);
  });

  it('takes the class and the attributes of whoever shows it on the badge itself', () => {
    const wrapper = mount(SlaBadge, { props: { sla: inThreeDays, now: NOW, withClock: true }, attrs: { class: 'mine', id: 'one' } });
    expect(wrapper.get('[data-part="sla-badge"]').classes()).toContain('mine');
    expect(wrapper.findAll('#one')).toHaveLength(1);
  });
});
