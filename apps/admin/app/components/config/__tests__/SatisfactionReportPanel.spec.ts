// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProductsSatisfactionSurveyMetrics200 } from '@tasuke/sdk';
import en from '../../../../i18n/locales/en.json';
import es from '../../../../i18n/locales/es.json';
import { setLocale } from '../../../test-support/setup';
import SatisfactionReportPanel from '../SatisfactionReportPanel.vue';

const REASON_A = '00000000-0000-7000-8000-000000000201';
const REASON_B = '00000000-0000-7000-8000-000000000202';
const REASON_GONE = '00000000-0000-7000-8000-000000000203';
const REASONS = [
  { id: REASON_A, text: 'Lento', archived: false },
  { id: REASON_B, text: 'Descortés', archived: true },
];
const metrics = (overrides: Partial<ProductsSatisfactionSurveyMetrics200> = {}): ProductsSatisfactionSurveyMetrics200 => ({
  from: '2026-09-29T03:00:00.000Z',
  to: '2026-10-29T03:00:00.000Z',
  sentCount: 8,
  respondedCount: 4,
  responseRatePercent: 50,
  csatPercent: 75,
  positiveCount: 3,
  ratingDistribution: [
    { scale: 'THUMBS', rating: 1, count: 3 },
    { scale: 'THUMBS', rating: 0, count: 1 },
  ],
  lowRatingReasons: [
    { reasonId: REASON_A, count: 2 },
    { reasonId: REASON_B, count: 1 },
    { reasonId: REASON_GONE, count: 1 },
  ],
  ...overrides,
});
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const panel = (value: ProductsSatisfactionSurveyMetrics200) => mount(SatisfactionReportPanel, { props: { metrics: value, reasons: REASONS, settingsTo: '/product/satisfaction-survey' }, global: { stubs: { NuxtLink } } });
const text = (wrapper: ReturnType<typeof panel>, part: string) => wrapper.get(`[data-part="${part}"]`).text();

afterEach(() => setLocale('es'));

describe('the CSAT report (ADR-0086 §7)', () => {
  it('shows CSAT, the response rate and the counts of the period', () => {
    const wrapper = panel(metrics());
    expect(text(wrapper, 'csat-report-csat')).toContain(es.config.satisfactionReport.percent.replace('{value}', '75'));
    expect(text(wrapper, 'csat-report-response-rate')).toContain(es.config.satisfactionReport.percent.replace('{value}', '50'));
    expect(text(wrapper, 'csat-report-sent')).toContain('8');
    expect(text(wrapper, 'csat-report-responded')).toContain('4');
  });

  it('shows every rating of the scale with its count and a bar as wide as its share', () => {
    const wrapper = panel(metrics());
    const rows = wrapper.findAll('[data-part="csat-report-rating"]');
    expect(rows.map((row) => row.get('[data-part="csat-report-rating-label"]').text())).toEqual([es.config.satisfactionReport.rating.THUMBS['1'], es.config.satisfactionReport.rating.THUMBS['0']]);
    expect(rows[0]!.text()).toContain(es.config.satisfactionReport.distribution.count.replace('{count}', '3').replace('{percent}', '75'));
    expect(rows[0]!.get('[data-part="csat-report-bar"]').attributes('style')).toContain('75%');
    expect(rows[1]!.get('[data-part="csat-report-bar"]').attributes('style')).toContain('25%');
  });

  it('lists the low-rating reasons with their counts by their current name, marking the archived ones and the ones no longer in the settings (ADR-0089 §2)', () => {
    const wrapper = panel(metrics());
    const rows = wrapper.findAll('[data-part="csat-report-reason"]');
    expect(rows.map((row) => [row.get('[data-part="csat-report-reason-name"]').text().replace(/\s+/g, ' '), row.get('[data-part="csat-report-reason-count"]').text()])).toEqual([
      ['Lento', '2'],
      [`Descortés ${es.config.satisfactionReport.reasons.archived}`, '1'],
      [es.config.satisfactionReport.reasons.removed, '1'],
    ]);
  });

  it('says there is no data instead of showing 0 when nobody answered', () => {
    const wrapper = panel(metrics({ respondedCount: 0, positiveCount: 0, csatPercent: null, responseRatePercent: 0, ratingDistribution: [], lowRatingReasons: [] }));
    const csat = wrapper.get('[data-part="csat-report-csat"]');
    expect(csat.text()).toContain(es.config.satisfactionReport.noValue);
    expect(csat.text()).toContain(es.config.satisfactionReport.noData);
    expect(csat.text()).not.toContain('0');
    expect(text(wrapper, 'csat-report-response-rate')).toContain(es.config.satisfactionReport.percent.replace('{value}', '0'));
    expect(wrapper.text()).toContain(es.config.satisfactionReport.distribution.empty);
    expect(wrapper.text()).toContain(es.config.satisfactionReport.reasons.empty);
  });

  it('shows the empty state, and no figures, when no survey was sent in the period', () => {
    const wrapper = panel(metrics({ sentCount: 0, respondedCount: 0, positiveCount: 0, csatPercent: null, responseRatePercent: null, ratingDistribution: [], lowRatingReasons: [] }));
    expect(text(wrapper, 'csat-report-empty')).toContain(es.config.satisfactionReport.empty.title);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="csat-report-settings"]').attributes('href')).toBe('/product/satisfaction-survey');
  });

  it('speaks English too', () => {
    setLocale('en');
    const wrapper = panel(metrics());
    expect(text(wrapper, 'csat-report-csat')).toContain(en.config.satisfactionReport.percent.replace('{value}', '75'));
    expect(wrapper.text()).toContain(en.config.satisfactionReport.distribution.title);
  });
});
