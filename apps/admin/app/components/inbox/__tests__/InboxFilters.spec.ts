// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS } from '../../../utils/ticket-query';
import type { Filters } from '../../../utils/ticket-query';
import InboxFilters from '../InboxFilters.vue';

const A1 = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const TOPIC = '1d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const TEAM = '2d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const base = {
  filters: DEFAULT_FILTERS,
  view: 'inbox' as const,
  topics: [{ id: TOPIC, name: 'Acceso' }],
  teams: [{ id: TEAM, name: 'Mesa de ayuda' }],
  agents: [{ id: A1, displayName: 'Ada Agent' }],
  productPrefix: 'MLS',
  customerName: undefined as string | undefined,
};
const make = (props: Record<string, unknown> = {}) => mount(InboxFilters, { props: { ...base, ...props } as never });
const lastUpdate = (wrapper: ReturnType<typeof make>): Filters => (wrapper.emitted('update:filters') ?? []).at(-1)?.[0] as Filters;

describe('the filter bar, in one compact row', () => {
  it('shows the number placeholder with the prefix of the product in use', () => {
    expect(make().get('input[type="search"]').attributes('placeholder')).toBe('MLS-1042');
  });

  // The sort lives in the head of the page beside the refresh; only where the filters fold into a sheet (a phone) does the bar carry it.
  it('does not hold the sort unless the page asks, and then as a select named for assistive technology only', async () => {
    expect(make({ filters: { sort: 'newest' } }).find('#filter-sort').exists()).toBe(false);
    const wrapper = make({ filters: { sort: 'newest' }, withSort: true });
    const label = wrapper.get('label[for="filter-sort"]');
    expect(label.text()).toBe('Orden');
    expect(label.classes()).toContain('sr-only');
    await wrapper.get('#filter-sort').setValue('oldest');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'oldest' });
  });

  it('keeps every control named for assistive technology, while the name is what the first option reads', () => {
    const wrapper = make();
    for (const [id, name] of [['status', 'Estado'], ['assignee', 'Asignado a'], ['priority', 'Prioridad'], ['topic', 'Tema'], ['team', 'Equipo']] as const) {
      const label = wrapper.get(`label[for="filter-${id}"]`);
      expect(label.text()).toBe(name);
      expect(label.classes()).toContain('sr-only');
    }
  });

  it('shows each filter that is on as a chip that says what it is and takes it off', async () => {
    const wrapper = make({ filters: { sort: 'newest', status: 'OPEN', assignee: A1, priority: 'URGENT', topicId: TOPIC, teamId: TEAM, number: 'MLS-7' } });
    expect(wrapper.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual([
      'Número: MLS-7',
      'Estado: Abierto',
      'Asignado a: Ada Agent',
      'Prioridad: Urgente',
      'Tema: Acceso',
      'Equipo: Mesa de ayuda',
    ]);
    await wrapper.findAll('[data-part="chip-remove"]')[1]!.trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest', assignee: A1, priority: 'URGENT', topicId: TOPIC, teamId: TEAM, number: 'MLS-7' });
    expect(wrapper.findAll('[data-part="chip-remove"]')[1]!.attributes('aria-label')).toBe('Quitar el filtro Estado: Abierto');
  });

  // ADR-0032 (updated): "other tickets of this customer" opens the inbox filtered by customer. The chip names the customer by the name the rows show, never by address.
  describe('the customer of the history', () => {
    const CUSTOMER = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';

    it('shows a chip with the name of the customer, and no other trace of them', () => {
      const wrapper = make({ filters: { sort: 'newest', contactId: CUSTOMER }, customerName: 'Jane Customer' });
      expect(wrapper.get('[data-part="chip"]').text()).toBe('Cliente: Jane Customer');
      expect(wrapper.html()).not.toContain(CUSTOMER);
    });

    it('says "this customer" while the name is not known yet', () => {
      expect(make({ filters: { sort: 'newest', contactId: CUSTOMER } }).get('[data-part="chip"]').text()).toBe('Cliente: este cliente');
    });

    it('takes the customer off with the chip, keeping the rest of the filters and the sort', async () => {
      const wrapper = make({ filters: { sort: 'oldest', contactId: CUSTOMER, status: 'OPEN' }, customerName: 'Jane Customer' });
      await wrapper.findAll('[data-part="chip-remove"]')[1]!.trigger('click');
      expect(lastUpdate(wrapper)).toEqual({ sort: 'oldest', status: 'OPEN' });
      expect(wrapper.findAll('[data-part="chip-remove"]')[0]!.attributes('aria-label')).toBe('Quitar el filtro Estado: Abierto');
    });

    it('clears it with the other filters', async () => {
      const wrapper = make({ filters: { sort: 'priority', contactId: CUSTOMER }, customerName: 'Jane Customer' });
      await wrapper.get('[data-part="clear"]').trigger('click');
      expect(lastUpdate(wrapper)).toEqual({ sort: 'priority' });
    });
  });

  it('shows no chips when nothing filters, and the sort is not a chip', () => {
    expect(make().find('[data-part="chip"]').exists()).toBe(false);
    expect(make({ filters: { sort: 'priority' } }).find('[data-part="chip"]').exists()).toBe(false);
  });

  it('says me and unassigned in words in the assignee chip', () => {
    expect(make({ filters: { sort: 'newest', assignee: 'me' } }).get('[data-part="chip"]').text()).toBe('Asignado a: Yo');
    expect(make({ filters: { sort: 'newest', assignee: 'unassigned' } }).get('[data-part="chip"]').text()).toBe('Asignado a: Sin asignar');
  });
});

describe('the filter bar', () => {
  it('filters by status category, in words, and by nothing when the empty option is chosen', async () => {
    const wrapper = make();
    const select = wrapper.get('#filter-status');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Estado', 'Nuevo', 'Abierto', 'Esperando al cliente', 'En pausa', 'Resuelto', 'Cerrado']);
    await select.setValue('OPEN');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', status: 'OPEN' });
    await wrapper.setProps({ filters: { sort: 'newest', status: 'OPEN' } });
    await wrapper.get('#filter-status').setValue('');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest' });
  });

  it('filters by assignee: me, unassigned or one agent', async () => {
    const wrapper = make();
    const select = wrapper.get('#filter-assignee');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Asignado', 'Yo', 'Sin asignar', 'Ada Agent']);
    await select.setValue(A1);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', assignee: A1 });
    await select.setValue('me');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', assignee: 'me' });
  });

  it('leaves the assignee filter out of the views that are about the assignee', () => {
    expect(make({ view: 'assigned' }).find('#filter-assignee').exists()).toBe(false);
    expect(make({ view: 'unassigned' }).find('#filter-assignee').exists()).toBe(false);
    expect(make({ view: 'discarded' }).find('#filter-assignee').exists()).toBe(true);
  });

  it('filters by priority, topic and team, and sorts', async () => {
    const wrapper = make();
    await wrapper.get('#filter-priority').setValue('URGENT');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', priority: 'URGENT' });
    await wrapper.get('#filter-topic').setValue(TOPIC);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicId: TOPIC });
    await wrapper.get('#filter-team').setValue(TEAM);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', teamId: TEAM });
    expect(wrapper.get('#filter-priority').findAll('option').map((o) => o.text())).toEqual(['Prioridad', 'Urgente', 'Alta', 'Normal', 'Baja']);
    expect(wrapper.find('#filter-sort').exists()).toBe(false); // the order of the list is in the head of the page
  });

  it('searches an exact ticket number, however it is typed', async () => {
    const wrapper = make();
    await wrapper.get('input[type="search"]').setValue('ibu 1042');
    await wrapper.get('form').trigger('submit');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', number: 'IBU-1042' });
  });

  it('says how a number is written when what was typed is not one, and filters nothing', async () => {
    const wrapper = make();
    await wrapper.get('input[type="search"]').setValue('1042');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('update:filters')).toBeUndefined();
    expect(wrapper.get('[data-part="error"]').text()).toBe('Escribe un número como MLS-1042');
  });

  it('clears the number when the search is emptied and sent', async () => {
    const wrapper = make({ filters: { sort: 'newest', number: 'IBU-7' } });
    expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('IBU-7');
    await wrapper.get('input[type="search"]').setValue('');
    await wrapper.get('form').trigger('submit');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest' });
  });

  it('offers to clear the filters only when some are on, and keeps the sort', async () => {
    expect(make().find('[data-part="clear"]').exists()).toBe(false);
    const wrapper = make({ filters: { sort: 'priority', status: 'OPEN', number: 'IBU-7' } });
    await wrapper.get('[data-part="clear"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'priority' });
  });

  it('can be folded away on a phone, and says how many filters are on', async () => {
    const wrapper = make({ filters: { sort: 'newest', status: 'OPEN', priority: 'HIGH' } });
    const toggle = wrapper.get('[data-part="toggle"]');
    expect(toggle.text()).toContain('Filtros');
    expect(toggle.text()).toContain('2');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
  });
});

// ADR-0042: a topic of the tree can bring its subtopics into the filter; the choices are the paths of the active topics.
describe('filtering by a topic with its subtopics', () => {
  const PARENT = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const LEAF = '4d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const topics = [
    { id: PARENT, name: 'Aplicación Mobile', hasChildren: true },
    { id: LEAF, name: 'Aplicación Mobile › Problema de Login', hasChildren: false },
  ];
  const box = (wrapper: ReturnType<typeof make>) => wrapper.find('[data-part="subtopics"] input[type="checkbox"]');

  it('offers to include the subtopics only for a chosen topic that has some', () => {
    expect(box(make({ topics })).exists()).toBe(false);
    expect(box(make({ topics, filters: { sort: 'triage', topicId: LEAF } })).exists()).toBe(false);
    expect(box(make({ topics, filters: { sort: 'triage', topicId: PARENT } })).exists()).toBe(true);
  });

  it('turns the subtopics on and off, and the chip says so', async () => {
    const wrapper = make({ topics, filters: { sort: 'triage', topicId: PARENT } });
    await box(wrapper).setValue(true);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicId: PARENT, topicScope: 'subtree' });
    const on = make({ topics, filters: { sort: 'triage', topicId: PARENT, topicScope: 'subtree' } });
    expect((box(on).element as HTMLInputElement).checked).toBe(true);
    expect(on.get('[data-part="chip"]').text()).toBe('Tema: Aplicación Mobile (con subtemas)');
    await box(on).setValue(false);
    expect(lastUpdate(on)).toEqual({ sort: 'triage', topicId: PARENT });
  });

  it('drops the subtopics with the topic: another topic or no topic starts without them', async () => {
    const wrapper = make({ topics, filters: { sort: 'triage', topicId: PARENT, topicScope: 'subtree' } });
    await wrapper.get('#filter-topic').setValue(LEAF);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicId: LEAF });
    await wrapper.get('[data-part="chip-remove"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
  });
});

// ADR-0058 §4: «Vencidos», a toggle of the bar like the others; the order stays the one the API gives the sort.
describe('the breached filter', () => {
  const box = (wrapper: ReturnType<typeof make>) => wrapper.find('[data-part="breached"] input[type="checkbox"]');

  it('turns «Vencidos» on and off without touching the sort, and the chip takes it off', async () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="breached"] label').text()).toBe('Vencidos');
    await box(wrapper).setValue(true);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', breached: true });
    const on = make({ filters: { sort: 'triage', breached: true } });
    expect((box(on).element as HTMLInputElement).checked).toBe(true);
    expect(on.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(['SLA vencido']);
    await on.get('[data-part="chip-remove"]').trigger('click');
    expect(lastUpdate(on)).toEqual({ sort: 'triage' });
    await box(on).setValue(false);
    expect(lastUpdate(on)).toEqual({ sort: 'triage' });
  });

  it('is not offered on the discarded list, where no clock runs', () => {
    expect(box(make({ view: 'discarded' })).exists()).toBe(false);
  });
});
