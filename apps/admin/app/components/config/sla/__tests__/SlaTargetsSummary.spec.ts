// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ProductSla } from '@tasuke/sdk';
import es from '../../../../../i18n/locales/es.json';
import SlaTargetsSummary from '../SlaTargetsSummary.vue';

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
const fill = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));

describe('the targets of an SLA policy, in words', () => {
  it('says each target in hours and minutes', () => {
    const wrapper = mount(SlaTargetsSummary, { props: { targets: SLA } });
    const customer = wrapper.get('[data-part="sla-summary-customer"]');
    expect(customer.get('[data-priority="URGENT"]').text()).toContain(fill(sla.summary.hours, { hours: 1 }));
    expect(customer.get('[data-priority="HIGH"]').text()).toContain(fill(sla.summary.hoursMinutes, { hours: 1, minutes: 30 }));
    expect(customer.get('[data-priority="NORMAL"]').text()).toContain(fill(sla.summary.minutes, { minutes: 45 }));
    expect(wrapper.get('[data-part="sla-summary-level-3"]').text()).toContain(fill(sla.levels.levelOf, { level: 3 }));
    expect(wrapper.get('[data-part="sla-summary-level-3"] [data-priority="URGENT"]').text()).toContain(fill(sla.summary.minutes, { minutes: 15 }));
    wrapper.unmount();
  });
});

describe('the targets of a policy of a product that does not measure the first response (ADR-0135 §1)', () => {
  it('shows no first-response target as in force and says why, once', () => {
    const wrapper = mount(SlaTargetsSummary, { props: { targets: SLA, measureFirstResponse: false } });
    const customer = wrapper.get('[data-part="sla-summary-customer"]');
    expect(customer.text()).not.toContain(sla.targets.firstResponse);
    expect(customer.get('[data-priority="URGENT"]').text()).toContain(fill(sla.summary.hours, { hours: 8 }));
    expect(wrapper.findAll('[data-part="sla-summary-not-measured"]')).toHaveLength(1);
    expect(wrapper.get('[data-part="sla-summary-not-measured"]').text()).toBe(sla.targets.notMeasured);
    wrapper.unmount();
  });

  it('shows the first-response targets and no text while the product measures it', () => {
    const wrapper = mount(SlaTargetsSummary, { props: { targets: SLA } });
    expect(wrapper.get('[data-part="sla-summary-customer"]').text()).toContain(sla.targets.firstResponse);
    expect(wrapper.find('[data-part="sla-summary-not-measured"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
