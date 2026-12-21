// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { EscalationFilters as Filters } from '../../../utils/escalation-query';
import EscalationFilters from '../EscalationFilters.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

const teams = [
  { id: 'tech', name: 'Tecnología' },
  { id: 'billing', name: 'Facturación' },
];
const bar = (filters: Partial<Filters> = {}, props: Record<string, unknown> = {}) =>
  mount(EscalationFilters, { props: { screen: 'queue', tabs: true, filters: { state: 'open', ...filters }, teams, ...props }, attachTo: document.body });
type Wrapper = ReturnType<typeof bar>;
const button = (wrapper: Wrapper, text: string) => wrapper.findAll('.filters__line button').find((found) => found.text().startsWith(text));
const last = (wrapper: Wrapper) => wrapper.emitted('update:filters')?.at(-1)?.[0];
const words = es.escalations.filters;

// ADR-0161 §4.
describe('the filters of the escalations', () => {
  it('are a named region with «Vencidas» and «En riesgo» first, each with how many it lists', () => {
    const wrapper = bar({}, { slaCounts: { breached: { count: 1, capped: false }, atRisk: { count: 1000, capped: true } } });
    expect(wrapper.get('section').attributes('aria-label')).toBe(words.label);
    expect(wrapper.get('[data-sla="breached"] [data-part="sla-count"]').text()).toBe('1');
    expect(wrapper.get('[data-sla="breached"] .sr-only').text()).toBe('1 derivación');
    expect(wrapper.get('[data-sla="atRisk"] [data-part="sla-count"]').text()).toBe('1000+');
    expect(bar().find('[data-part="sla-count"]').exists()).toBe(false);
  });

  it('list one of the two at a time, and a second press takes it off', async () => {
    const wrapper = bar({ sla: 'breached', teamId: 'tech' });
    expect(wrapper.get('[data-sla="breached"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-sla="atRisk"]').attributes('aria-pressed')).toBe('false');
    await wrapper.get('[data-sla="atRisk"]').trigger('click');
    expect(last(wrapper)).toEqual({ state: 'open', sla: 'atRisk', teamId: 'tech' });
    await wrapper.get('[data-sla="breached"]').trigger('click');
    expect(last(wrapper)).toEqual({ state: 'open', teamId: 'tech' });
  });

  it('of the queue are «Asignadas a mí» and the team', async () => {
    const wrapper = bar({ sort: 'subject' });
    expect(button(wrapper, words.openedByMe)).toBeUndefined();
    await button(wrapper, words.assignedToMe)?.trigger('click');
    expect(last(wrapper)).toEqual({ state: 'open', sort: 'subject', assignee: 'me' });
    await wrapper.get('[data-filter="team"] [data-part="filter-trigger"]').trigger('click');
    await wrapper.findAll('[data-filter="team"] label').find((choice) => choice.text() === 'Facturación')?.get('input').setValue(true);
    expect(last(wrapper)).toEqual({ state: 'open', sort: 'subject', teamId: 'billing' });
    expect(bar({ teamId: 'billing' }).get('[data-filter="team"] [data-part="filter-said"]').text()).toContain('Facturación');
    expect(bar({}, { teams: teams.slice(0, 1) }).find('[data-filter="team"]').exists()).toBe(false); // one team is nothing to choose
  });

  it('of «Mis derivaciones» are the views «Asignadas a mí» and «Derivé yo», one at a time', async () => {
    const wrapper = bar({ scope: 'assigned' }, { screen: 'mine', teams: [] });
    expect(wrapper.find('[data-filter="team"]').exists()).toBe(false);
    expect(button(wrapper, words.assignedToMe)?.attributes('aria-pressed')).toBe('true');
    await button(wrapper, words.openedByMe)?.trigger('click');
    expect(last(wrapper)).toEqual({ state: 'open', scope: 'opened' });
    await button(wrapper, words.assignedToMe)?.trigger('click');
    expect(last(wrapper)).toEqual({ state: 'open' });
  });

  it('say an old address of the closed ones as a filter to take off, where the tabs cannot', async () => {
    const wrapper = bar({ state: 'closed' });
    expect(wrapper.get('[data-filter="state"]').text()).toContain(es.escalations.tabs.closed);
    await wrapper.get('[data-filter="state"] [data-part="filter-clear"]').trigger('click');
    expect(last(wrapper)).toEqual({ state: 'open' });
    expect(bar({ state: 'closed' }, { tabs: false }).find('[data-filter="state"]').exists()).toBe(false); // the board shows every state
  });

  it('go off together with «Limpiar», which is there only while one is on, and leaves the tab and the order', async () => {
    expect(bar({ state: 'PENDING', sort: 'team' }).find('[data-part="clear"]').exists()).toBe(false);
    const wrapper = bar({ state: 'PENDING', sort: 'team', sla: 'breached', assignee: 'me', teamId: 'tech' });
    await wrapper.get('[data-part="clear"]').trigger('click');
    expect(last(wrapper)).toEqual({ state: 'PENDING', sort: 'team' });
    expect(document.activeElement).toBe(wrapper.get('[data-sla="breached"]').element); // «Limpiar» is gone: the focus stays on the line
  });

  it('wait in a sheet on a phone, with the order of the list, and say how many are on', async () => {
    const wrapper = bar({ assignee: 'me' }, { order: { sort: 'default', options: [{ value: 'default', label: 'SLA: vence antes' }, { value: 'subject', label: 'Asunto: de la A a la Z' }] } });
    expect(wrapper.get('[data-part="toggle"] [data-part="toggle-count"]').text()).toBe('1');
    await wrapper.get('[data-part="toggle"]').trigger('click');
    const rows = () => wrapper.findAll('dialog [data-row]');
    expect(rows().map((row) => row.attributes('data-row'))).toEqual(['sort', 'assignee', 'team']);
    expect(wrapper.get('dialog [data-part="sheet-show"]').text()).toBe(words.show);
    await wrapper.get('dialog [data-row="sort"] button').trigger('click');
    await wrapper.findAll('dialog label').find((choice) => choice.text() === 'Asunto: de la A a la Z')?.get('input').setValue(true);
    expect(last(wrapper)).toEqual({ state: 'open', assignee: 'me', sort: 'subject' });
  });
});
