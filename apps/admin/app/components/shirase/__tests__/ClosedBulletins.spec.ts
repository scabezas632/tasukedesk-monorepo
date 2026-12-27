// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import ClosedBulletins from '../../../pages/shirase/bulletins/closed.vue';
import { maintenance, summary } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
beforeAll(() => setDisplayTimeZone('UTC'));

describe('the closed bulletins', () => {
  it('adds how many people an incident affected to its note, and nothing for none', async () => {
    const closed = { closedAt: '2026-12-26T10:30:00.000Z' };
    const items = [summary({ ...closed, affectedCount: 23 }), summary({ ...closed, id: 'b2', affectedCount: 0 }), maintenance({ ...closed, affectedCount: null })];
    vi.stubGlobal('useHead', () => {});
    vi.stubGlobal('useApi', () => () => Promise.resolve({ items, nextCursor: null }));
    const wrapper = mount(ClosedBulletins, { global: { stubs: { NuxtLink } } });
    await flushPromises();
    const rows = wrapper.findAll('[data-part="closed-item"]').map((row) => row.text());
    expect(rows[0]).toContain('iBuilder · Ingreso. 23 personas afectadas');
    expect(rows[1]).not.toContain('afectada');
    expect(rows[2]).not.toContain('afectada');
  });

  it('says in the same line how many tickets are linked to each', async () => {
    const closed = { closedAt: '2026-12-26T10:30:00.000Z' };
    const items = [summary({ ...closed, affectedCount: 23, linkedTicketCount: 7 }), maintenance({ ...closed, affectedCount: null, linkedTicketCount: 1 })];
    vi.stubGlobal('useHead', () => {});
    vi.stubGlobal('useApi', () => () => Promise.resolve({ items, nextCursor: null }));
    const wrapper = mount(ClosedBulletins, { global: { stubs: { NuxtLink } } });
    await flushPromises();
    const rows = wrapper.findAll('[data-part="closed-item"]').map((row) => row.text());
    expect(rows[0]).toContain('iBuilder · Ingreso. 23 personas afectadas, 7 tickets vinculados');
    expect(rows[1]).toContain('Agilice · Documentos. 1 ticket vinculado');
  });
});
