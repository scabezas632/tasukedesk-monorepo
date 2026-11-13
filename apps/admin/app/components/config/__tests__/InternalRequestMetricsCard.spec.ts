// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { InternalRequestMetrics } from '@tasuke/sdk';
import en from '../../../../i18n/locales/en.json';
import es from '../../../../i18n/locales/es.json';
import { setLocale } from '../../../test-support/setup';
import InternalRequestMetricsCard from '../InternalRequestMetricsCard.vue';

const TI = '00000000-0000-7000-8000-0000000000b1';
const GONE = '00000000-0000-7000-8000-0000000000b2';
const metrics = (overrides: Partial<InternalRequestMetrics> = {}): InternalRequestMetrics => ({
  from: '2026-09-29T03:00:00.000Z',
  to: '2026-10-29T03:00:00.000Z',
  ticketCount: 3,
  waitingSeconds: 26 * 3600,
  byProduct: [
    { productId: TI, name: 'TI', ticketCount: 3, waitingSeconds: 20 * 3600 },
    { productId: GONE, name: null, ticketCount: 1, waitingSeconds: 45 * 60 },
  ],
  ...overrides,
});
const card = (value: InternalRequestMetrics) => mount(InternalRequestMetricsCard, { props: { metrics: value } });
const text = (wrapper: ReturnType<typeof card>, part: string) => wrapper.get(`[data-part="${part}"]`).text();

afterEach(() => setLocale('es'));

describe('InternalRequestMetricsCard (ADR-0110 §6)', () => {
  it('shows the tickets that depended on another product and the time they waited, in total and by destination product', () => {
    const wrapper = card(metrics());
    expect(text(wrapper, 'internal-request-metrics-tickets')).toContain('3');
    expect(text(wrapper, 'internal-request-metrics-waiting')).toContain('1 d 2 h');
    const rows = wrapper.findAll('[data-part="internal-request-metrics-row"]').map((row) => row.findAll('th, td').map((cell) => cell.text()));
    expect(rows).toEqual([
      ['TI', '3', '20 h 0 min'],
      [es.config.internalRequestMetrics.unknownProduct, '1', '45 min'],
    ]);
  });

  it('says the sum by product may exceed the total, since a ticket can wait on two products at once', () => {
    expect(text(card(metrics()), 'internal-request-metrics-overlap')).toBe(es.config.internalRequestMetrics.overlap);
  });

  it('says no ticket depended on another product instead of a table of zeros', () => {
    const wrapper = card(metrics({ ticketCount: 0, waitingSeconds: 0, byProduct: [] }));
    expect(text(wrapper, 'internal-request-metrics-empty')).toBe(es.config.internalRequestMetrics.empty);
    expect(wrapper.find('[data-part="internal-request-metrics-row"]').exists()).toBe(false);
  });

  it('speaks English too', () => {
    setLocale('en');
    const wrapper = card(metrics());
    expect(wrapper.text()).toContain(en.config.internalRequestMetrics.title);
    expect(text(wrapper, 'internal-request-metrics-overlap')).toBe(en.config.internalRequestMetrics.overlap);
  });
});
