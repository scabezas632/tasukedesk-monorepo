// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TicketSla, TicketSlaClock } from '@tasuke/sdk';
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
});
