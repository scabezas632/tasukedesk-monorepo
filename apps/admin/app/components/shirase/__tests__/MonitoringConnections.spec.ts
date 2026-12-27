// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { setDisplayTimeZone } from '../../../utils/format';
import MonitoringConnections from '../monitoring/MonitoringConnections.vue';
import { NOW, summary } from './monitoring-fixtures';

const copy = es.shirase.monitoring;
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const make = (props: Record<string, unknown> = {}) => mount(MonitoringConnections, { props: { items: [summary()], administers: true, now: NOW, ...props } as never, attachTo: document.body, global: { stubs: { NuxtLink } } });
const rows = (wrapper: ReturnType<typeof make>) => wrapper.findAll('[data-part="connection"]');

beforeAll(() => setDisplayTimeZone('UTC'));
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the connections of the organization', () => {
  it('says of each its tool and when its last signal came, and leads to its page', () => {
    const wrapper = make({ items: [summary(), summary({ id: 'c2', tool: 'ALERTMANAGER', name: 'Infra', lastSignalAt: '2026-12-25T18:40:00.000Z', ignored: 3 }), summary({ id: 'c3', tool: 'GRAFANA', name: 'Pruebas', lastSignalAt: null, createdAt: '2026-12-26T09:00:00.000Z' })] });
    expect(rows(wrapper).map((row) => row.get('a').attributes('href'))).toEqual(['/shirase/monitoring/c1', '/shirase/monitoring/c2', '/shirase/monitoring/c3']);
    expect(rows(wrapper)[0]!.text()).toContain('New Relic. Última señal hace 12 min');
    expect(rows(wrapper)[1]!.text()).toContain('Alertmanager. Última señal ayer a las 18:40');
    expect(rows(wrapper)[2]!.text()).toContain('Grafana. Creada hoy por Grace Hopper');
    expect(rows(wrapper).map((row) => row.find('[data-part="ignored"], [data-part="waiting"]').exists())).toEqual([false, true, true]);
    expect(rows(wrapper)[1]!.get('[data-part="ignored"]').text()).toBe('3 señales ignoradas hoy');
    expect(rows(wrapper)[2]!.get('[data-part="waiting"]').text()).toBe(copy.list.waiting);
    expect(wrapper.get('[data-part="connect"]').attributes('href')).toBe('/shirase/monitoring/new');
  });

  it('keeps the revoked ones behind one row that opens them in place', async () => {
    const wrapper = make({ items: [summary(), summary({ id: 'r1', name: 'Vieja', revokedAt: '2026-12-20T10:00:00.000Z' })] });
    expect(rows(wrapper)).toHaveLength(1);
    expect(wrapper.get('[data-part="revoked"]').text()).toContain('1 conexión revocada');
    const see = wrapper.get('[data-part="revoked"] button');
    expect([see.text(), see.attributes('aria-expanded')]).toEqual(['Ver', 'false']);
    await see.trigger('click');
    expect(rows(wrapper).map((row) => row.text())).toEqual([expect.any(String), expect.stringContaining('New Relic. Revocada el 20 dic 2026 a las 10:00')]);
    expect(see.attributes('aria-expanded')).toBe('true');
  });

  it('offers the five tools without connections, each leading to the guided page with it chosen, and no action in the header', () => {
    const wrapper = make({ items: [] });
    expect(wrapper.get('h2').text()).toBe(copy.empty.title);
    expect(wrapper.findAll('[data-part="tool"]').map((tool) => [tool.get('a').attributes('href'), tool.text()])).toEqual([
      ['/shirase/monitoring/new?tool=NEW_RELIC', 'New RelicCon un aviso webhook de sus workflows'],
      ['/shirase/monitoring/new?tool=DATADOG', 'DatadogCon su integración de webhooks'],
      ['/shirase/monitoring/new?tool=GRAFANA', 'GrafanaCon un punto de contacto webhook'],
      ['/shirase/monitoring/new?tool=ALERTMANAGER', 'AlertmanagerCon un receptor webhook (Prometheus)'],
      ['/shirase/monitoring/new?tool=OTHER', 'Otra herramientaCualquiera que pueda llamar a una dirección web'],
    ]);
    expect(wrapper.text()).toContain(copy.empty.note);
    expect(wrapper.find('[data-part="connect"]').exists()).toBe(false);
  });

  it('tells who only publishes that an administrator connects it', () => {
    const empty = make({ items: [], administers: false });
    expect(empty.text()).toContain(copy.empty.readOnly);
    expect(empty.findAll('[data-part="tool"]')).toHaveLength(0);
    expect(make({ administers: false }).find('[data-part="connect"]').exists()).toBe(false);
  });
});
