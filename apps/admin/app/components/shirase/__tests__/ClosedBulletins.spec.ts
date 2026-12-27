// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import ClosedBulletins from '../../../pages/shirase/bulletins/closed.vue';
import { alertsSummary, maintenance, person, prepared, summary } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
beforeAll(() => setDisplayTimeZone('UTC'));

let route: { query: Record<string, string> };
const replace = vi.fn((to: { query: Record<string, string> }) => Object.assign(route, { query: to.query }));
beforeEach(() => {
  route = reactive({ query: {} });
  replace.mockClear();
});

async function open({ closed = [], discarded = [], counts = Promise.resolve({ open: [], drafts: [], closedCount: 18, discardedCount: 3 }) }: { closed?: BulletinSummary[]; discarded?: BulletinSummary[]; counts?: Promise<unknown> }) {
  const api = vi.fn((url: string): Promise<unknown> => {
    if (url === '/api/bulletins') return counts;
    return Promise.resolve({ items: url.startsWith('/api/bulletins/discarded') ? discarded : closed, nextCursor: null });
  });
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('useApi', () => api);
  vi.stubGlobal('useRoute', () => route);
  vi.stubGlobal('useRouter', () => ({ replace }));
  const wrapper = mount(ClosedBulletins, { global: { stubs: { NuxtLink } } });
  await flushPromises();
  return { wrapper, api, rows: (part: string) => wrapper.findAll(`[data-part="${part}"]`).map((row) => row.text()) };
}

describe('the closed bulletins', () => {
  const closed = { closedAt: '2026-12-26T10:30:00.000Z' };

  it('adds how many people an incident affected to its note, and nothing for none', async () => {
    const { rows } = await open({ closed: [summary({ ...closed, affectedCount: 23 }), summary({ ...closed, id: 'b2', affectedCount: 0 }), maintenance({ ...closed, affectedCount: null })] });
    expect(rows('closed-item')[0]).toContain('iBuilder · Ingreso. 23 personas afectadas');
    expect(rows('closed-item')[1]).not.toContain('afectada');
    expect(rows('closed-item')[2]).not.toContain('afectada');
  });

  it('says in the same line how many tickets are linked to each', async () => {
    const { rows } = await open({ closed: [summary({ ...closed, affectedCount: 23, linkedTicketCount: 7 }), maintenance({ ...closed, affectedCount: null, linkedTicketCount: 1 })] });
    expect(rows('closed-item')[0]).toContain('iBuilder · Ingreso. 23 personas afectadas, 7 tickets vinculados');
    expect(rows('closed-item')[1]).toContain('Agilice · Documentos. 1 ticket vinculado');
  });
});

describe('the discarded drafts', () => {
  const alerts = alertsSummary({ sources: ['Alertmanager'], services: { names: ['purchases-api'], more: 0 }, total: 1, active: 0, firstFiredAt: '2026-12-23T10:08:00.000Z', recoveredAt: '2026-12-23T10:20:00.000Z' });
  const alone = prepared({ alerts, discarded: { at: '2026-12-24T10:20:00.000Z', by: null, into: null } });

  it('are a tab beside the published ones, each with how many there are, and the address says which one is open', async () => {
    const { wrapper, rows } = await open({ closed: [summary({ closedAt: '2026-12-26T10:30:00.000Z' })], discarded: [alone] });
    expect(wrapper.findAll('[role="tab"]').map((tab) => tab.text())).toEqual(['Publicados 18', 'Descartados 3']);
    expect([rows('closed-item').length, rows('discarded-item').length]).toEqual([1, 0]);
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenCalledExactlyOnceWith({ path: '/shirase/bulletins/closed', query: { tab: 'discarded' } });
    expect([rows('closed-item').length, rows('discarded-item').length]).toEqual([0, 1]);
    await wrapper.findAll('[role="tab"]')[0]!.trigger('click');
    expect(replace).toHaveBeenLastCalledWith({ path: '/shirase/bulletins/closed', query: {} });
  });

  it('say what they were about, which alert left them, and that they went away by themselves', async () => {
    route.query = { tab: 'discarded' };
    const { wrapper, api, rows } = await open({ discarded: [alone, prepared({ id: 'd3', title: '', components: [], alerts: { ...alerts, total: 2, sources: ['New Relic', 'Grafana'] }, discarded: { at: '2026-12-18T03:41:00.000Z', by: null, into: null } })] });
    expect(api.mock.calls.map(([url]) => url)).not.toContain('/api/bulletins/closed?limit=30');
    expect(rows('discarded-item')[0]).toContain('Problemas en Ingreso y App Onsite');
    expect(rows('discarded-item')[0]).toContain('iBuilder · Ingreso, App Onsite. Alerta de Alertmanager por purchases-api');
    expect(rows('discarded-item')[0]).toContain('Descartado solo el 24 dic 2026, 10:20. Se había recuperado en 12 min.');
    expect(rows('discarded-item')[1]).toContain('Sin componente');
    expect(rows('discarded-item')[1]).toContain('Alertas de New Relic y Grafana por purchases-api');
    expect(wrapper.get('[data-part="discarded-item"] a').attributes('href')).toBe('/shirase/bulletins/d2');
  });

  it('name no tool once its connection is gone', async () => {
    route.query = { tab: 'discarded' };
    const { rows } = await open({ discarded: [prepared({ ...alone, alerts: { ...alerts, sources: [] } })] });
    expect(rows('discarded-item')[0]).toContain('iBuilder · Ingreso, App Onsite. Alerta por purchases-api');
  });

  it('say who discarded one, of an alert or written by a person', async () => {
    route.query = { tab: 'discarded' };
    const { rows } = await open({ discarded: [prepared({ alerts, discarded: { at: '2026-12-21T16:02:00.000Z', by: person, into: null } }), summary({ id: 'd4', publishedAt: null, discarded: { at: '2026-12-21T16:02:00.000Z', by: { agentId: 'gone', displayName: null }, into: null } })] });
    expect(rows('discarded-item')[0]).toMatch(/Descartado por Grace Hopper el 21 dic 2026, 16:02\.\s*Abrir$/);
    expect(rows('discarded-item')[1]).toContain('Descartado por alguien que ya no está el 21 dic 2026, 16:02.');
    expect(rows('discarded-item')[1]).not.toContain('Alerta de');
  });

  it('are read without their count when it cannot be known, and say when there is none', async () => {
    route.query = { tab: 'discarded' };
    const { wrapper } = await open({ counts: Promise.reject(new Error('offline')) });
    expect(wrapper.findAll('[role="tab"]').map((tab) => tab.text())).toEqual(['Publicados', 'Descartados']);
    expect(wrapper.text()).toContain('Aún no hay borradores descartados.');
  });
});
