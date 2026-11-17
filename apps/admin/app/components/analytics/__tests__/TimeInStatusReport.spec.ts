// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { TimeInStatusMetrics } from '@tasuke/sdk';
import en from '../../../../i18n/locales/en.json';
import es from '../../../../i18n/locales/es.json';
import { setLocale } from '../../../test-support/setup';
import TimeInStatusReport from '../TimeInStatusReport.vue';

const ANALYSIS = '00000000-0000-7000-8000-0000000000a1';
const DEVELOPMENT = '00000000-0000-7000-8000-0000000000a2';
const GONE = '00000000-0000-7000-8000-0000000000a9';
const NAMES = new Map([[ANALYSIS, 'En análisis'], [DEVELOPMENT, 'Con desarrollo']]);
const statusName = (id: string | null | undefined): string | undefined => NAMES.get(id ?? '');

const metrics = (): TimeInStatusMetrics => ({
  from: '2026-10-01T03:00:00.000Z',
  to: '2026-11-01T03:00:00.000Z',
  categories: [
    {
      category: 'OPEN',
      ticketCount: 4,
      totalSeconds: 4 * 86400 + 7200,
      averageSeconds: 90000,
      totalBusinessSeconds: 90000,
      averageBusinessSeconds: 3600,
      statuses: [
        { statusId: ANALYSIS, ticketCount: 3, totalSeconds: 3600, averageSeconds: 1200, totalBusinessSeconds: 1800, averageBusinessSeconds: 600 },
        { statusId: DEVELOPMENT, ticketCount: 2, totalSeconds: 86400, averageSeconds: 43200, totalBusinessSeconds: 28800, averageBusinessSeconds: 14400 },
        { statusId: GONE, ticketCount: 1, totalSeconds: 120, averageSeconds: 120, totalBusinessSeconds: 60, averageBusinessSeconds: 60 },
      ],
    },
    { category: 'NEW', ticketCount: 1, totalSeconds: 30, averageSeconds: 30, totalBusinessSeconds: 0, averageBusinessSeconds: 0, statuses: [{ statusId: ANALYSIS, ticketCount: 1, totalSeconds: 30, averageSeconds: 30, totalBusinessSeconds: 0, averageBusinessSeconds: 0 }] },
  ],
});
const report = (value: TimeInStatusMetrics = metrics()) => mount(TimeInStatusReport, { props: { metrics: value, statusName } });
const rowOf = (wrapper: ReturnType<typeof report>, category: string) => wrapper.get(`[data-part="time-in-status-category"][data-category="${category}"]`);

afterEach(() => setLocale('es'));

describe('the time in status report (ADR-0114)', () => {
  it('lists the categories in their fixed order with the tickets, the time and the average per ticket', () => {
    const wrapper = report();
    const rows = wrapper.findAll('[data-part="time-in-status-category"]');
    expect(rows.map((row) => row.attributes('data-category'))).toEqual(['NEW', 'OPEN']);
    expect(rowOf(wrapper, 'OPEN').get('[data-part="time-in-status-category-name"]').text()).toBe(es.tickets.category.OPEN);
    expect(rowOf(wrapper, 'OPEN').get('[data-part="time-in-status-tickets"]').text()).toBe('4');
  });

  it('shows the time in both units, wall-clock and business hours, as days, hours and minutes', () => {
    const wrapper = report();
    const open = rowOf(wrapper, 'OPEN');
    expect(open.get('[data-part="time-in-status-wall-total"]').text()).toBe('4d 2h');
    expect(open.get('[data-part="time-in-status-wall-average"]').text()).toBe('1d 1h');
    expect(open.get('[data-part="time-in-status-business-total"]').text()).toBe('1d 1h');
    expect(open.get('[data-part="time-in-status-business-average"]').text()).toBe('1h');
    expect(rowOf(wrapper, 'NEW').get('[data-part="time-in-status-business-total"]').text()).toBe('0m');
    expect(wrapper.text()).toContain(es.analytics.timeInStatus.wallClock);
    expect(wrapper.text()).toContain(es.analytics.timeInStatus.business);
  });

  it('hides the statuses of a category until it is opened, then lists them by time with the names of the catalog', async () => {
    const wrapper = report();
    expect(wrapper.find('[data-part="time-in-status-status"]').exists()).toBe(false);
    const toggle = rowOf(wrapper, 'OPEN').get('[data-part="time-in-status-category-toggle"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    const names = wrapper.findAll('[data-part="time-in-status-status-name"]').map((cell) => cell.text());
    expect(names).toEqual(['Con desarrollo', 'En análisis', es.analytics.timeInStatus.removedStatus]);
    const first = wrapper.findAll('[data-part="time-in-status-status"]')[0]!;
    expect(first.get('[data-part="time-in-status-wall-total"]').text()).toBe('1d');
    expect(first.get('[data-part="time-in-status-business-average"]').text()).toBe('4h');
    expect(wrapper.text()).not.toContain(GONE);
    await toggle.trigger('click');
    expect(wrapper.find('[data-part="time-in-status-status"]').exists()).toBe(false);
  });

  it('opens each category on its own', async () => {
    const wrapper = report();
    await rowOf(wrapper, 'NEW').get('[data-part="time-in-status-category-toggle"]').trigger('click');
    expect(wrapper.findAll('[data-part="time-in-status-status-name"]').map((cell) => cell.text())).toEqual(['En análisis']);
  });

  it('says no time was measured in the period instead of showing an empty table', () => {
    const wrapper = report({ ...metrics(), categories: [] });
    expect(wrapper.get('[data-part="time-in-status-empty"]').text()).toContain(es.analytics.timeInStatus.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('speaks English when the panel does', () => {
    setLocale('en');
    const wrapper = report();
    expect(wrapper.text()).toContain(en.analytics.timeInStatus.wallClock);
    expect(rowOf(wrapper, 'OPEN').get('[data-part="time-in-status-category-name"]').text()).toBe(en.tickets.category.OPEN);
  });
});
