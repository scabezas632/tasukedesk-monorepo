// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ProductSla, Team } from '@tasuke/sdk';
import es from '../../../../../i18n/locales/es.json';
import SlaSummary from '../SlaSummary.vue';

const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const day = [{ start: '09:00', end: '18:00' }];
const SLA: ProductSla = {
  enabled: true,
  pauseOnHold: false,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: [],
  calendar: {
    timeZone: 'America/Santiago',
    weeklySchedule: { MONDAY: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }], TUESDAY: day, WEDNESDAY: day, THURSDAY: day, FRIDAY: day, SATURDAY: [], SUNDAY: [] },
    holidays: ['2026-12-25'],
  },
  customerTargets: {
    URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    HIGH: { firstResponseMinutes: 90, resolutionMinutes: 1080 },
    NORMAL: { firstResponseMinutes: 45, resolutionMinutes: 1620 },
    LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
  },
  defaultLevelTargets: { URGENT: level(30, 240), HIGH: level(120, 540), NORMAL: level(240, 1080), LOW: level(540, 2160) },
  levelTargets: [{ level: 3, targets: { URGENT: level(15, 120), HIGH: level(60, 300), NORMAL: level(120, 600), LOW: level(240, 1200) } }],
};
const sla = es.config.sla;

describe('the SLA of a product, read by a member who does not administer it', () => {
  it('shows the whole configuration with no field to change and no save', () => {
    const wrapper = mount(SlaSummary, { props: { settings: SLA } });
    expect(wrapper.find('input, select, textarea, button').exists()).toBe(false);
    expect(wrapper.get('[data-part="sla-read-only"]').text()).toBe(sla.summary.readOnly);
    expect(wrapper.get('[data-part="sla-summary-enabled"]').text()).toContain(sla.summary.on);
    expect(wrapper.get('[data-part="sla-summary-pause"]').text()).toContain(sla.summary.off);
    expect(wrapper.text()).toContain('America/Santiago');
    expect(wrapper.get('[data-part="sla-summary-day-MONDAY"]').text()).toContain('09:00–13:00, 14:00–18:00');
    expect(wrapper.get('[data-part="sla-summary-day-SATURDAY"]').text()).toContain(sla.calendar.closed);
    expect(wrapper.get('[data-part="sla-summary-holidays"]').text()).toContain('2026-12-25');
    wrapper.unmount();
  });

  // ADR-0060 §2: the targets are the policies'; the «Políticas» tab shows them.
  it('shows no targets: they belong to the policies', () => {
    const wrapper = mount(SlaSummary, { props: { settings: SLA } });
    expect(wrapper.find('[data-part="sla-summary-customer"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="sla-targets-moved"]').text()).toBe(sla.general.targetsMoved);
    wrapper.unmount();
  });
});

describe('the first-response switch, read by a member who does not administer it (ADR-0135 §1)', () => {
  it('says it is on, without the not-measured text', () => {
    const wrapper = mount(SlaSummary, { props: { settings: SLA } });
    expect(wrapper.get('[data-part="sla-summary-measure-first-response"]').text()).toContain(sla.measureFirstResponse);
    expect(wrapper.get('[data-part="sla-summary-measure-first-response"]').text()).toContain(sla.summary.on);
    expect(wrapper.text()).not.toContain(sla.targets.notMeasured);
    wrapper.unmount();
  });

  it('says it is off and that the product does not measure the first response', () => {
    const wrapper = mount(SlaSummary, { props: { settings: { ...SLA, measureFirstResponse: false } } });
    expect(wrapper.get('[data-part="sla-summary-measure-first-response"]').text()).toContain(sla.summary.off);
    expect(sla.targets.notMeasured).toBe('Este producto no mide la primera respuesta.');
    expect(wrapper.get('[data-part="sla-summary-not-measured"]').text()).toBe(sla.targets.notMeasured);
    wrapper.unmount();
  });
});

describe('the teams that measure the time to take, read by a member who does not administer it (ADR-0136 §1)', () => {
  const team = (id: string, name: string, level: number): Team => ({ id, name, level, helpDesk: level === 1, memberIds: [], productId: 'p1' });
  const TEAMS = [team('t-help', 'Mesa de ayuda', 1), team('t-tech', 'Tecnología', 2), team('t-ops', 'Operaciones', 3)];

  it('names the teams that do not measure it, with no field to change', () => {
    expect(sla.takeTeams.notMeasured).toBe('No miden el tiempo para tomar: {teams}.');
    const wrapper = mount(SlaSummary, { props: { settings: { ...SLA, unmeasuredTakeTeamIds: ['t-tech', 't-help'] }, teams: TEAMS } });
    expect(wrapper.get('[data-part="sla-summary-take-teams"] h2').text()).toBe(sla.takeTeams.title);
    expect(wrapper.get('[data-part="sla-summary-take-team-t-tech"]').text()).toContain(sla.summary.off);
    expect(wrapper.get('[data-part="sla-summary-take-team-t-ops"]').text()).toContain(sla.summary.on);
    expect(wrapper.get('[data-part="sla-summary-take-teams-not-measured"]').text()).toBe('No miden el tiempo para tomar: Tecnología.');
    expect(wrapper.find('[data-part="sla-summary-take-team-t-help"]').exists()).toBe(false);
    expect(wrapper.find('input, select, textarea, button').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says nothing about not measuring when every team measures it', () => {
    const wrapper = mount(SlaSummary, { props: { settings: SLA, teams: TEAMS } });
    expect(wrapper.get('[data-part="sla-summary-take-team-t-tech"]').text()).toContain(sla.summary.on);
    expect(wrapper.find('[data-part="sla-summary-take-teams-not-measured"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('hides the section when the product has no escalated team, and still renders without the teams prop', () => {
    const wrapper = mount(SlaSummary, { props: { settings: SLA } });
    expect(wrapper.find('[data-part="sla-summary-take-teams"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="sla-summary-measure-first-response"]').text()).toContain(sla.measureFirstResponse);
    wrapper.unmount();
  });
});
