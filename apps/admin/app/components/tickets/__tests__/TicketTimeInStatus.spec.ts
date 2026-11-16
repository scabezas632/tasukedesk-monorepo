// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TicketTimeInStatus, TimeInStatusInterval } from '@tasuke/sdk';
import { setLocale } from '../../../test-support/setup';
import Section from '../TicketTimeInStatus.vue';

const interval = (overrides: Partial<TimeInStatusInterval> = {}): TimeInStatusInterval => ({
  kind: 'STATUS',
  statusId: 's-a',
  statusName: 'En progreso',
  statusCategory: 'OPEN',
  enteredAt: '2026-11-10T09:00:00.000Z',
  exitedAt: '2026-11-10T10:00:00.000Z',
  seconds: 3600,
  businessSeconds: 3600,
  ...overrides,
});

const view = (overrides: Partial<TicketTimeInStatus> = {}): TicketTimeInStatus => ({
  ticketId: 'tk1',
  measurement: 'MEASURED',
  intervals: [],
  totals: [],
  origin: null,
  ...overrides,
});

let calls: string[];
let answer: () => Promise<TicketTimeInStatus>;
beforeEach(() => {
  calls = [];
  answer = () => Promise.resolve(view());
  const api = vi.fn((url: string) => {
    calls.push(url);
    return answer();
  });
  Object.assign(globalThis, { useApi: () => api });
  setLocale('es');
});
afterEach(() => {
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
async function opened(body: TicketTimeInStatus, ticketId = 'tk1') {
  answer = () => Promise.resolve(body);
  const wrapper = mount(Section, { props: { ticketId }, attachTo: document.body, global: { stubs: { NuxtLink } } });
  await wrapper.get('[data-part="toggle"]').trigger('click');
  await flushPromises();
  return wrapper;
}

describe('the time in each status of a ticket (ADR-0114)', () => {
  it('reads nothing until the agent opens the section, then reads the ticket once', async () => {
    const wrapper = mount(Section, { props: { ticketId: 'tk1' }, attachTo: document.body, global: { stubs: { NuxtLink } } });
    await flushPromises();
    expect(calls).toEqual([]);
    expect(wrapper.get('[data-part="toggle"]').attributes('aria-expanded')).toBe('false');
    await wrapper.get('[data-part="toggle"]').trigger('click');
    await flushPromises();
    expect(calls).toEqual(['/api/tickets/tk1/time-in-status']);
    await wrapper.get('[data-part="toggle"]').trigger('click'); // closes
    await wrapper.get('[data-part="toggle"]').trigger('click'); // opens again
    await flushPromises();
    expect(calls).toHaveLength(1);
    wrapper.unmount();
  });

  it('shows the totals per status in wall-clock and in business time, both named', async () => {
    const wrapper = await opened(
      view({
        intervals: [interval()],
        totals: [
          { statusId: 's-a', statusName: 'En progreso', statusCategory: 'OPEN', seconds: 14_400, businessSeconds: 7_200 },
          { statusId: 's-b', statusName: null, statusCategory: 'WAITING_CUSTOMER', seconds: 90_061, businessSeconds: 3_600 },
        ],
      }),
    );
    const head = wrapper.get('[data-part="totals"]').text();
    expect(head).toContain('Tiempo real');
    expect(head).toContain('Horas hábiles');
    const rows = wrapper.findAll('[data-total]');
    expect(rows.map((row) => row.attributes('data-total'))).toEqual(['s-a', 's-b']);
    expect(rows[0]?.text()).toContain('En progreso');
    expect(rows[0]?.text()).toContain('4h');
    expect(rows[0]?.text()).toContain('2h');
    expect(rows[1]?.text()).toContain('Esperando al cliente'); // no name: the category says it
    expect(rows[1]?.text()).toContain('1d 1h 1m');
    wrapper.unmount();
  });

  it('lists the intervals in order with their status, both durations and the one still running', async () => {
    const wrapper = await opened(
      view({
        intervals: [interval(), interval({ statusId: 's-b', statusName: 'En espera', statusCategory: 'ON_HOLD', seconds: 7_200, businessSeconds: 1_800, exitedAt: null })],
        totals: [{ statusId: 's-a', statusName: 'En progreso', statusCategory: 'OPEN', seconds: 3_600, businessSeconds: 3_600 }],
      }),
    );
    const rows = wrapper.findAll('[data-interval]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.text()).toContain('En progreso');
    expect(rows[0]?.text()).toContain('1h');
    expect(rows[1]?.text()).toContain('En espera');
    expect(rows[1]?.text()).toContain('2h');
    expect(rows[1]?.text()).toContain('30m');
    expect(rows[1]?.text()).toContain('En curso');
    expect(rows[0]?.text()).not.toContain('En curso');
    wrapper.unmount();
  });

  it('marks the triage and discarded intervals as the system ones, and never counts them in the totals', async () => {
    const wrapper = await opened(
      view({
        intervals: [
          interval({ kind: 'TRIAGE', statusId: null, statusName: null, statusCategory: null, businessSeconds: null }),
          interval(),
          interval({ kind: 'DISCARDED', statusId: null, statusName: null, statusCategory: null, exitedAt: null, seconds: null, businessSeconds: null }),
        ],
        totals: [{ statusId: 's-a', statusName: 'En progreso', statusCategory: 'OPEN', seconds: 3_600, businessSeconds: 3_600 }],
      }),
    );
    const rows = wrapper.findAll('[data-interval]');
    expect(rows.map((row) => row.attributes('data-interval-kind'))).toEqual(['TRIAGE', 'STATUS', 'DISCARDED']);
    expect(rows[0]?.text()).toContain('Triage · sistema');
    expect(rows[2]?.text()).toContain('Descartado · sistema');
    expect(rows[0]?.find('[data-part="system"]').exists()).toBe(true);
    expect(rows[1]?.find('[data-part="system"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-total]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('lists a CLOSED interval without a duration', async () => {
    const wrapper = await opened(
      view({
        intervals: [interval(), interval({ statusId: 's-c', statusName: 'Cerrado', statusCategory: 'CLOSED', exitedAt: null, seconds: null, businessSeconds: null })],
        totals: [{ statusId: 's-a', statusName: 'En progreso', statusCategory: 'OPEN', seconds: 3_600, businessSeconds: 3_600 }],
      }),
    );
    const closed = wrapper.findAll('[data-interval]')[1];
    expect(closed?.text()).toContain('Cerrado');
    expect(closed?.find('[data-part="no-duration"]').exists()).toBe(true);
    expect(closed?.text()).toContain('Sin duración');
    expect(wrapper.findAll('[data-total]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says a pending ticket is not available yet, with no intervals or totals', async () => {
    const wrapper = await opened(view({ measurement: 'PENDING' }));
    expect(wrapper.get('[data-part="pending"]').text()).toContain('aún no está disponible');
    expect(wrapper.find('[data-part="totals"]').exists()).toBe(false);
    expect(wrapper.find('[data-interval]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says an imported ticket is not measured, with no intervals or totals', async () => {
    const wrapper = await opened(view({ measurement: 'IMPORTED' }));
    expect(wrapper.get('[data-part="imported"]').text()).toContain('se importó');
    expect(wrapper.find('[data-part="totals"]').exists()).toBe(false);
    expect(wrapper.find('[data-interval]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the origin of a moved ticket apart, with its number, its product and a link to the origin ticket', async () => {
    const wrapper = await opened(
      view({
        intervals: [interval()],
        totals: [{ statusId: 's-a', statusName: 'En progreso', statusCategory: 'OPEN', seconds: 3_600, businessSeconds: 3_600 }],
        origin: {
          kind: 'MOVE',
          ticketId: 'origin-1',
          number: 'TEC-7',
          productId: 'p-tec',
          productName: 'Tecnología',
          intervals: [interval({ statusName: 'Nuevo', statusCategory: 'NEW' }), interval({ kind: 'DISCARDED', statusId: null, statusName: null, statusCategory: null, exitedAt: null, seconds: null, businessSeconds: null })],
        },
      }),
    );
    const origin = wrapper.get('[data-part="origin"]');
    expect(origin.text()).toContain('TEC-7');
    expect(origin.text()).toContain('Tecnología');
    expect(origin.get('a').attributes('href')).toBe('/inbox/origin-1');
    expect(origin.findAll('[data-interval]').map((row) => row.attributes('data-interval-kind'))).toEqual(['STATUS', 'DISCARDED']);
    expect(wrapper.findAll('[data-part="origin"] [data-total]')).toHaveLength(0); // never summed across the two tickets
    wrapper.unmount();
  });

  it('shows no origin block for a ticket that was not moved', async () => {
    const wrapper = await opened(view({ intervals: [interval()] }));
    expect(wrapper.find('[data-part="origin"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says it could not read the time, by the code of the refusal, and reads again on retry', async () => {
    answer = () => Promise.reject(Object.assign(new Error('NOT_FOUND'), { data: { data: { code: 'NOT_FOUND' } } }));
    const wrapper = mount(Section, { props: { ticketId: 'tk1' }, attachTo: document.body, global: { stubs: { NuxtLink } } });
    await wrapper.get('[data-part="toggle"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('No pudimos leer el tiempo en cada estado.');
    answer = () => Promise.resolve(view({ intervals: [interval()] }));
    await wrapper.get('[data-part="retry"]').trigger('click');
    await flushPromises();
    expect(calls).toHaveLength(2);
    expect(wrapper.findAll('[data-interval]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('drops what it read when the agent moves to another ticket and reads the new one only if it is open', async () => {
    const wrapper = await opened(view({ intervals: [interval()] }));
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect(calls).toEqual(['/api/tickets/tk1/time-in-status', '/api/tickets/tk2/time-in-status']);
    wrapper.unmount();
  });

  it('speaks English when the panel does', async () => {
    setLocale('en');
    const wrapper = await opened(view({ intervals: [interval({ kind: 'TRIAGE', statusId: null, statusName: null, statusCategory: null, businessSeconds: null })] }));
    expect(wrapper.text()).toContain('Triage · system');
    wrapper.unmount();
  });
});
