// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { setDisplayTimeZone } from '../../../utils/format';
import { DEFAULT_FILTERS, OPENING_FILTERS } from '../../../utils/ticket-query';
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
/** Each bar is unmounted after its test: an open multi-select keeps its listeners on the document. */
const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});
const make = (props: Record<string, unknown> = {}) => {
  const wrapper = mount(InboxFilters, { props: { ...base, ...props } as never });
  mounted.push(wrapper);
  return wrapper;
};
const lastUpdate = (wrapper: ReturnType<typeof make>): Filters => (wrapper.emitted('update:filters') ?? []).at(-1)?.[0] as Filters;
const triggerOf = (wrapper: ReturnType<typeof make>, id: string) => wrapper.get(`#filter-${id} [data-part="multi-select-trigger"]`);
/** Opens the multi-select of a filter and answers its options as the words of their checkboxes. */
async function openFilter(wrapper: ReturnType<typeof make>, id: string): Promise<string[]> {
  if (wrapper.find(`#filter-${id} [data-part="menu-panel"]`).exists()) return optionsOf(wrapper, id);
  await triggerOf(wrapper, id).trigger('click');
  await nextTick();
  return optionsOf(wrapper, id);
}
const optionsOf = (wrapper: ReturnType<typeof make>, id: string) => wrapper.findAll(`#filter-${id} [data-part="menu-panel"] label`).map((label) => label.text());
/** Checks (or unchecks) the option of a filter that reads `label`. */
async function pick(wrapper: ReturnType<typeof make>, id: string, label: string, on = true): Promise<void> {
  await openFilter(wrapper, id);
  const row = wrapper.findAll(`#filter-${id} [data-part="menu-panel"] .check`).find((check) => check.get('label').text() === label);
  await row!.get('input').setValue(on);
}

describe('the filter bar, in one compact row', () => {
  it('invites a text or a number with the prefix of the product in use', () => {
    expect(make().get('input[type="search"]').attributes('placeholder')).toBe('Texto o MLS-1042');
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

  it('names every multi-select by what it filters, short on its button and in full on its group of options', async () => {
    const wrapper = make();
    for (const [id, short, name] of [['status', 'Estado', 'Estado'], ['assignee', 'Asignado', 'Asignado a'], ['priority', 'Prioridad', 'Prioridad'], ['topic', 'Tema', 'Tema'], ['team', 'Equipo', 'Equipo']] as const) {
      expect(triggerOf(wrapper, id).text()).toBe(short);
      await openFilter(wrapper, id);
      expect(wrapper.get(`#filter-${id} [role="group"]`).attributes('aria-label')).toBe(name);
    }
  });

  it('shows each filter that is on as a chip that says what it is and takes it off', async () => {
    const wrapper = make({ filters: { sort: 'newest', statuses: ['OPEN'], assignees: [A1], priorities: ['URGENT'], topicIds: [TOPIC], teamIds: [TEAM], number: 'MLS-7' } });
    expect(wrapper.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual([
      'Número: MLS-7',
      'Estado: Abierto',
      'Asignado a: Ada Agent',
      'Prioridad: Urgente',
      'Tema: Acceso',
      'Equipo: Mesa de ayuda',
    ]);
    await wrapper.findAll('[data-part="chip-remove"]')[1]!.trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest', assignees: [A1], priorities: ['URGENT'], topicIds: [TOPIC], teamIds: [TEAM], number: 'MLS-7' });
    expect(wrapper.findAll('[data-part="chip-remove"]')[1]!.attributes('aria-label')).toBe('Quitar el filtro Estado: Abierto');
  });

  it('shows one chip per value of a filter that takes several, and its chip takes only that value off', async () => {
    const wrapper = make({ filters: { sort: 'newest', statuses: ['NEW', 'OPEN'], priorities: ['URGENT', 'HIGH'] } });
    expect(wrapper.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(['Estado: Nuevo', 'Estado: Abierto', 'Prioridad: Urgente', 'Prioridad: Alta']);
    await wrapper.findAll('[data-part="chip-remove"]')[3]!.trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest', statuses: ['NEW', 'OPEN'], priorities: ['URGENT'] });
    await wrapper.setProps({ filters: { sort: 'newest', priorities: ['URGENT'] } });
    await wrapper.get('[data-part="chip-remove"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest' });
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
      const wrapper = make({ filters: { sort: 'oldest', contactId: CUSTOMER, statuses: ['OPEN'] }, customerName: 'Jane Customer' });
      await wrapper.findAll('[data-part="chip-remove"]')[1]!.trigger('click');
      expect(lastUpdate(wrapper)).toEqual({ sort: 'oldest', statuses: ['OPEN'] });
      expect(wrapper.findAll('[data-part="chip-remove"]')[0]!.attributes('aria-label')).toBe('Quitar el filtro Estado: Abierto');
    });

    it('clears it with the other filters', async () => {
      const wrapper = make({ filters: { sort: 'priority', contactId: CUSTOMER }, customerName: 'Jane Customer' });
      await wrapper.get('[data-part="clear"]').trigger('click');
      expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, sort: 'priority' });
    });
  });

  it('shows no chips when nothing filters, and the sort is not a chip', () => {
    expect(make().find('[data-part="chip"]').exists()).toBe(false);
    expect(make({ filters: { sort: 'priority' } }).find('[data-part="chip"]').exists()).toBe(false);
  });

  it('says me and unassigned in words in the assignee chip', () => {
    expect(make({ filters: { sort: 'newest', assignees: ['me', 'unassigned'] } }).findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(['Asignado a: Yo', 'Asignado a: Sin asignar']);
  });
});

describe('the filter bar', () => {
  it('filters by several status categories, in words, and by none when the last one is taken off', async () => {
    const wrapper = make();
    expect(await openFilter(wrapper, 'status')).toEqual(['Nuevo', 'Abierto', 'Esperando al cliente', 'En pausa', 'Resuelto', 'Cerrado']);
    await pick(wrapper, 'status', 'Abierto');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', statuses: ['OPEN'] });
    await wrapper.setProps({ filters: { sort: 'newest', statuses: ['OPEN'] } });
    await pick(wrapper, 'status', 'Nuevo');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest', statuses: ['NEW', 'OPEN'] });
    expect(triggerOf(wrapper, 'status').text()).toBe('Estado: Abierto');
    await pick(wrapper, 'status', 'Abierto', false);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest' });
  });

  // ADR-0134 §3: «Yo» and «Sin asignar» keep their place; the agents follow by name, without the logged-in one, whom «Yo» stands for.
  it('lists the other agents by name after «Yo» and «Sin asignar», and not the logged-in agent again', async () => {
    const agents = [{ id: 'z', displayName: 'Zoe' }, { id: A1, displayName: 'Marta Me' }, { id: 'b', displayName: 'Abel' }];
    expect(await openFilter(make({ agents, meId: A1 }), 'assignee')).toEqual(['Yo', 'Sin asignar', 'Abel', 'Zoe']);
  });

  it('still names the logged-in agent in the chip of an address that holds their id', () => {
    const agents = [{ id: A1, displayName: 'Marta Me' }];
    expect(make({ agents, meId: A1, filters: { sort: 'newest', assignees: [A1] } }).findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(['Asignado a: Marta Me']);
  });

  it('filters by assignee: me, unassigned and agents, mixed at will', async () => {
    const wrapper = make();
    expect(await openFilter(wrapper, 'assignee')).toEqual(['Yo', 'Sin asignar', 'Ada Agent']);
    await pick(wrapper, 'assignee', 'Ada Agent');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', assignees: [A1] });
    await wrapper.setProps({ filters: { sort: 'triage', assignees: [A1] } });
    await pick(wrapper, 'assignee', 'Sin asignar');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', assignees: ['unassigned', A1] });
  });

  it('leaves the assignee filter out of the views that are about the assignee', () => {
    expect(make({ view: 'assigned' }).find('#filter-assignee').exists()).toBe(false);
    expect(make({ view: 'unassigned' }).find('#filter-assignee').exists()).toBe(false);
    expect(make({ view: 'discarded' }).find('#filter-assignee').exists()).toBe(true);
  });

  it('filters by priority, topic and team, and sorts', async () => {
    const wrapper = make();
    expect(await openFilter(wrapper, 'priority')).toEqual(['Urgente', 'Alta', 'Normal', 'Baja']);
    await pick(wrapper, 'priority', 'Urgente');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', priorities: ['URGENT'] });
    await pick(wrapper, 'topic', 'Acceso');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [TOPIC] });
    await pick(wrapper, 'team', 'Mesa de ayuda');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', teamIds: [TEAM] });
    expect(wrapper.find('#filter-sort').exists()).toBe(false); // the order of the list is in the head of the page
  });

  // The API takes several values per filter (OR within, AND across): the bar combines them.
  // Where the tickets came from (`Ticket.source`), in the words of the panel.
  it('filters by source, in words, with a chip per source that takes it off', async () => {
    const wrapper = make({ filters: { sort: 'triage' } });
    expect(await openFilter(wrapper, 'source')).toEqual(['Widget', 'Correo', 'API', 'Solicitud interna']);
    await pick(wrapper, 'source', 'Correo');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', sources: ['EMAIL'] });
    await wrapper.setProps({ filters: { sort: 'triage', sources: ['EMAIL', 'WEB'] } });
    expect(wrapper.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(expect.arrayContaining([expect.stringContaining('Canal: Correo'), expect.stringContaining('Canal: Widget')]));
  });

  it('combines several values of several filters in one search', async () => {
    const wrapper = make({ filters: { sort: 'triage', priorities: ['URGENT'] } });
    await pick(wrapper, 'priority', 'Alta');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', priorities: ['URGENT', 'HIGH'] });
    await wrapper.setProps({ filters: { sort: 'triage', priorities: ['URGENT', 'HIGH'] } });
    expect(triggerOf(wrapper, 'priority').text()).toBe('Prioridad (2)');
    await pick(wrapper, 'status', 'Nuevo');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', priorities: ['URGENT', 'HIGH'], statuses: ['NEW'] });
  });

  it('searches an exact ticket number, however it is typed, through the address as today and with no text search', async () => {
    const wrapper = make();
    await wrapper.get('input[type="search"]').setValue('ibu 1042');
    await wrapper.get('form').trigger('submit');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', number: 'IBU-1042' });
    expect(wrapper.emitted('search')).toBeUndefined();
  });

  // ADR-0082 §5: anything else is a text search, held by the page alone: it never becomes a filter, and so never reaches the address or the history.
  describe('a text search', () => {
    it('asks the page for a text search and leaves the filters (and so the address) alone', async () => {
      const wrapper = make({ filters: { sort: 'newest', priorities: ['URGENT'] } });
      await wrapper.get('input[type="search"]').setValue('  factura duplicada ');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('search')).toEqual([['factura duplicada']]);
      expect(wrapper.emitted('update:filters')).toBeUndefined();
    });

    it('is a text search for a bare number too: the text indexes hold the number', async () => {
      const wrapper = make();
      await wrapper.get('input[type="search"]').setValue('1042');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('search')).toEqual([['1042']]);
      expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
    });

    it('takes the exact number off when a text search replaces it', async () => {
      const wrapper = make({ filters: { sort: 'newest', number: 'IBU-7' } });
      await wrapper.get('input[type="search"]').setValue('factura');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('search')).toEqual([['factura']]);
      expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, sort: 'newest' });
    });

    it('says a text is too short under 3 characters, and asks for nothing', async () => {
      const wrapper = make();
      await wrapper.get('input[type="search"]').setValue('ab');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('search')).toBeUndefined();
      expect(wrapper.emitted('update:filters')).toBeUndefined();
      const hint = wrapper.get('[data-part="error"]');
      expect(hint.text()).toBe('Escribe al menos 3 caracteres, o un número como MLS-1042 (zendesk 12345 para un ticket importado).');
      expect(wrapper.get('input[type="search"]').attributes('aria-describedby')).toBe(hint.attributes('id'));
    });

    it('takes up to 200 characters in the box', () => {
      expect(make().get('input[type="search"]').attributes('maxlength')).toBe('200');
    });

    it('keeps the text of the search in the box and shows it as a chip that ends it', async () => {
      const wrapper = make({ searchText: 'factura' });
      expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('factura');
      const chip = wrapper.findAll('[data-part="chip"]');
      expect(chip.map((one) => one.text())).toEqual(['Texto: factura']);
      await wrapper.get('[data-part="chip-remove"]').trigger('click');
      expect(wrapper.emitted('search')).toEqual([[undefined]]);
    });

    it('ends the text search when the box is emptied and sent, and with the other filters when they are cleared', async () => {
      const emptied = make({ searchText: 'factura' });
      await emptied.get('input[type="search"]').setValue('');
      await emptied.get('form').trigger('submit');
      expect(emptied.emitted('search')).toEqual([[undefined]]);

      const cleared = make({ searchText: 'factura', filters: { sort: 'newest' } });
      await cleared.get('[data-part="clear"]').trigger('click');
      expect(cleared.emitted('search')).toEqual([[undefined]]);
      expect(lastUpdate(cleared)).toEqual({ ...OPENING_FILTERS, sort: 'newest' });
    });

    it('ends the text search when an exact number replaces it', async () => {
      const wrapper = make({ searchText: 'factura' });
      await wrapper.get('input[type="search"]').setValue('IBU-7');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('search')).toEqual([[undefined]]);
      expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', number: 'IBU-7' });
    });

    it('keeps what is being typed when another filter changes', async () => {
      const wrapper = make();
      await wrapper.get('input[type="search"]').setValue('logo');
      await wrapper.setProps({ filters: { sort: 'triage', priorities: ['LOW'] } });
      expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('logo');
    });

    it('empties the box when the page ends the search', async () => {
      const wrapper = make({ searchText: 'factura' });
      await wrapper.setProps({ searchText: undefined });
      expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('');
    });
  });

  // ADR-0078 §5: the Zendesk number of an imported ticket, with the word in front, is a search of its own, shown as the header shows it.
  it('searches the Zendesk number of an imported ticket', async () => {
    const wrapper = make();
    await wrapper.get('input[type="search"]').setValue('zendesk 12345');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('update:filters')?.[0]?.[0]).toMatchObject({ number: 'Zendesk #12345' });
  });

  it('clears the number when the search is emptied and sent', async () => {
    const wrapper = make({ filters: { sort: 'newest', number: 'IBU-7' } });
    expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('IBU-7');
    await wrapper.get('input[type="search"]').setValue('');
    await wrapper.get('form').trigger('submit');
    expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, sort: 'newest' });
  });

  it('offers to clear the filters only when some are on, and keeps the sort', async () => {
    expect(make().find('[data-part="clear"]').exists()).toBe(false);
    const wrapper = make({ filters: { sort: 'priority', statuses: ['OPEN'], number: 'IBU-7' } });
    await wrapper.get('[data-part="clear"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, sort: 'priority' });
  });

  it('can be folded away on a phone, and says how many filters are on', async () => {
    const wrapper = make({ filters: { sort: 'newest', statuses: ['OPEN'], priorities: ['HIGH'] } });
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
    expect(box(make({ topics, filters: { sort: 'triage', topicIds: [LEAF] } })).exists()).toBe(false);
    expect(box(make({ topics, filters: { sort: 'triage', topicIds: [PARENT] } })).exists()).toBe(true);
    expect(box(make({ topics, filters: { sort: 'triage', topicIds: [LEAF, PARENT] } })).exists()).toBe(true);
  });

  it('turns the subtopics on and off, and the chip says so', async () => {
    const wrapper = make({ topics, filters: { sort: 'triage', topicIds: [PARENT] } });
    await box(wrapper).setValue(true);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [PARENT], topicScope: 'subtree' });
    const on = make({ topics, filters: { sort: 'triage', topicIds: [PARENT, LEAF], topicScope: 'subtree' } });
    expect((box(on).element as HTMLInputElement).checked).toBe(true);
    expect(on.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(['Tema: Aplicación Mobile (con subtemas)', 'Tema: Aplicación Mobile › Problema de Login']);
    await box(on).setValue(false);
    expect(lastUpdate(on)).toEqual({ sort: 'triage', topicIds: [PARENT, LEAF] });
  });

  it('drops the subtopics with the topics that have some: topics without subtopics, or no topic, start without them', async () => {
    const wrapper = make({ topics, filters: { sort: 'triage', topicIds: [PARENT], topicScope: 'subtree' } });
    await pick(wrapper, 'topic', 'Aplicación Mobile › Problema de Login');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [PARENT, LEAF], topicScope: 'subtree' });
    await wrapper.setProps({ filters: { sort: 'triage', topicIds: [PARENT, LEAF], topicScope: 'subtree' } });
    await pick(wrapper, 'topic', 'Aplicación Mobile', false);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [LEAF] });
    await wrapper.setProps({ filters: { sort: 'triage', topicIds: [LEAF] } });
    await wrapper.get('[data-part="chip-remove"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
  });

  it('keeps the subtopics when a topic goes before the topics are known: unknown is not «without subtopics»', async () => {
    const wrapper = make({ topics: [], filters: { sort: 'triage', topicIds: [PARENT, LEAF], topicScope: 'subtree' } });
    await wrapper.get('[data-part="chip-remove"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [LEAF], topicScope: 'subtree' });
  });

  it('keeps the subtopics when a remaining topic is missing from the known topics', async () => {
    const wrapper = make({ topics: [topics[0]!], filters: { sort: 'triage', topicIds: [PARENT, LEAF], topicScope: 'subtree' } });
    await wrapper.get('[data-part="chip-remove"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [LEAF], topicScope: 'subtree' });
  });

  it('drops the subtopics with the last topic, known or not', async () => {
    const wrapper = make({ topics: [], filters: { sort: 'triage', topicIds: [PARENT], topicScope: 'subtree' } });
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

// ADR-0128 §4: «Creado» and «Resuelto», two ranges of days both included and picked on a calendar whose end is optional, cut in the zone the panel shows dates in; the address
// holds the instants. Today is 20 November 2026 for the calendar.
describe('the date range filters', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T15:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    setDisplayTimeZone(null);
  });
  const trigger = (wrapper: ReturnType<typeof make>, range: string) => wrapper.get(`[data-part="range-${range}"] [data-part="date-range-trigger"]`);
  const openRange = async (wrapper: ReturnType<typeof make>, range: string): Promise<void> => {
    await trigger(wrapper, range).trigger('click');
    await flushPromises();
  };
  const day = (wrapper: ReturnType<typeof make>, value: string) => wrapper.get(`[data-day="${value}"]`);

  it('turns the days picked into instants of the agent\'s zone, the last day included, and shows each range on its button and as a chip', async () => {
    setDisplayTimeZone('America/Santiago');
    const wrapper = make();
    expect(trigger(wrapper, 'created').text()).toBe('Creado');
    expect(trigger(wrapper, 'solved').text()).toBe('Resuelto');
    await openRange(wrapper, 'created');
    await day(wrapper, '2026-11-01').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', createdFrom: '2026-11-01T03:00:00.000Z' });

    const ranged = make({ filters: { sort: 'triage', createdFrom: '2026-11-01T03:00:00.000Z', createdTo: '2026-12-01T03:00:00.000Z', solvedTo: '2026-12-01T03:00:00.000Z' } });
    expect(trigger(ranged, 'created').text()).toBe('Creado: 1 nov 2026 – 30 nov 2026');
    expect(trigger(ranged, 'solved').text()).toBe('Resuelto: hasta 30 nov 2026');
    await openRange(ranged, 'solved');
    await day(ranged, '2026-11-15').trigger('click');
    expect(lastUpdate(ranged)).toEqual({ sort: 'triage', createdFrom: '2026-11-01T03:00:00.000Z', createdTo: '2026-12-01T03:00:00.000Z', solvedFrom: '2026-11-15T03:00:00.000Z', solvedTo: '2026-12-01T03:00:00.000Z' });
    expect(ranged.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(['Creado: 1 nov 2026 – 30 nov 2026', 'Resuelto: hasta 30 nov 2026']);
  });

  it('keeps a start alone as a range with no end, takes a later day as its end, and starts again from a day picked in a whole range', async () => {
    setDisplayTimeZone('UTC');
    const open = make({ filters: { sort: 'triage', createdFrom: '2026-11-10T00:00:00.000Z' } });
    expect(trigger(open, 'created').text()).toBe('Creado: desde 10 nov 2026');
    await openRange(open, 'created');
    await day(open, '2026-11-25').trigger('click');
    expect(lastUpdate(open)).toEqual({ sort: 'triage', createdFrom: '2026-11-10T00:00:00.000Z', createdTo: '2026-11-26T00:00:00.000Z' });

    const whole = make({ filters: { sort: 'triage', createdFrom: '2026-11-10T00:00:00.000Z', createdTo: '2026-11-21T00:00:00.000Z' } });
    await openRange(whole, 'created');
    await day(whole, '2026-11-05').trigger('click');
    expect(lastUpdate(whole)).toEqual({ sort: 'triage', createdFrom: '2026-11-05T00:00:00.000Z' });
  });

  it('takes a whole range off with its chip, or with «Limpiar» in the calendar', async () => {
    setDisplayTimeZone('UTC');
    const wrapper = make({ filters: { sort: 'triage', createdFrom: '2026-11-01T00:00:00.000Z', createdTo: '2026-12-01T00:00:00.000Z' } });
    await openRange(wrapper, 'created');
    await wrapper.get('[data-part="calendar-clear"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
    await wrapper.get('[data-part="chip-remove"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
  });
});

// ADR-0091 §4: the tags of the ticket and those of its company are two filters, each of several values; an archived tag stays a choice (tickets keep it), marked.
describe('the tag filters', () => {
  const CHURN = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const OLD = '4d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const tags = [{ id: CHURN, name: 'Riesgo de churn', archived: false }, { id: OLD, name: 'Migración', archived: true }];

  it('offer every tag of the catalog, an archived one marked, and filter by the tags of the ticket and of its company apart', async () => {
    const wrapper = make({ tags });
    expect(await openFilter(wrapper, 'tag')).toEqual(['Riesgo de churn', 'Migración (archivada)']);
    await pick(wrapper, 'tag', 'Migración (archivada)');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', tagIds: [OLD] });
    expect(await openFilter(wrapper, 'company-tag')).toEqual(['Riesgo de churn', 'Migración (archivada)']);
    await pick(wrapper, 'company-tag', 'Riesgo de churn');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', companyTagIds: [CHURN] });
  });

  it('show a chip per tag that says which filter it is and takes only that tag off', async () => {
    const wrapper = make({ tags, filters: { sort: 'triage', tagIds: [CHURN], companyTagIds: [OLD] } });
    expect(wrapper.findAll('[data-part="chip"]').map((chip) => chip.text())).toEqual(['Etiqueta del ticket: Riesgo de churn', 'Etiqueta de la empresa: Migración (archivada)']);
    await wrapper.findAll('[data-part="chip-remove"]')[0]!.trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', companyTagIds: [OLD] });
  });
});

// ADR-0118 §10, Q9: a field of the product, then its value by type; each clause a chip; and the columns of chosen fields, which are not filters.
describe('the custom field filter and columns', () => {
  const PLATFORM = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
  const URGENT = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
  const MODULES = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
  const SEATS = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
  const NOTES = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
  const field = (id: string, label: string, type: string, options: Array<{ value: string; label: string }> = []) =>
    ({ id, key: label.toLowerCase(), label, type, options, archived: false, fill: 'MANUAL', source: 'STATIC', trust: null, help: null, condition: null, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false });
  const customFields = [
    field(PLATFORM, 'Plataforma', 'SELECT', [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }]),
    field(URGENT, 'Urgente', 'CHECKBOX'),
    field(MODULES, 'Módulos', 'MULTI_SELECT', [{ value: 'billing', label: 'Facturación' }, { value: 'stock', label: 'Inventario' }]),
    field(SEATS, 'Puestos', 'NUMBER'),
    field(NOTES, 'Notas', 'TEXT'),
  ];

  it('offers every field but a TEXT one, and sets «is» on a SELECT and a CHECKBOX', async () => {
    const wrapper = make({ customFields });
    expect(wrapper.findAll('#filter-field option').map((option) => option.text())).toEqual(['Campo', 'Plataforma', 'Urgente', 'Módulos', 'Puestos']);
    await wrapper.get('#filter-field').setValue(PLATFORM);
    await wrapper.get('#filter-field-value').setValue('app');
    expect(lastUpdate(wrapper).customFields).toEqual([{ fieldId: PLATFORM, op: 'is', value: 'app' }]);
    await wrapper.get('#filter-field').setValue(URGENT);
    expect(wrapper.findAll('#filter-field-value option').map((option) => option.text())).toEqual(['Cualquiera', 'Sí', 'No']);
  });

  it('sets «includes» for each option of a MULTI_SELECT, and a range on a NUMBER keeping the other bound', async () => {
    const wrapper = make({ customFields });
    await wrapper.get('#filter-field').setValue(MODULES);
    await pick(wrapper, 'field-options', 'Facturación');
    expect(lastUpdate(wrapper).customFields).toEqual([{ fieldId: MODULES, op: 'includes', value: 'billing' }]);

    const ranged = make({ customFields, filters: { sort: 'triage', customFields: [{ fieldId: SEATS, op: 'gte', value: '10' }] } });
    expect((ranged.get('#filter-field').element as HTMLSelectElement).value).toBe(SEATS); // what is on can be changed
    await ranged.get('#filter-field-to').setValue('20');
    expect(lastUpdate(ranged).customFields).toEqual([{ fieldId: SEATS, op: 'gte', value: '10' }, { fieldId: SEATS, op: 'lte', value: '20' }]);
    await ranged.get('#filter-field-from').setValue('');
    expect(lastUpdate(ranged)).not.toHaveProperty('customFields'); // no bound left: the field's filter is off
  });

  it('shows each clause as a chip in words, which takes that clause alone off; clearing keeps the columns', async () => {
    const filters = { sort: 'triage' as const, customFields: [{ fieldId: PLATFORM, op: 'is' as const, value: 'app' }, { fieldId: SEATS, op: 'gte' as const, value: '10' }], columns: [NOTES] };
    const wrapper = make({ customFields, filters });
    const chips = wrapper.findAll('[data-part="chip"]');
    expect(chips.map((chip) => chip.text())).toEqual(expect.arrayContaining(['Plataforma: App móvil', 'Puestos: desde 10']));
    await chips.find((chip) => chip.text().startsWith('Plataforma'))!.get('button').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', customFields: [{ fieldId: SEATS, op: 'gte', value: '10' }], columns: [NOTES] });
    await wrapper.get('[data-part="clear"]').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, columns: [NOTES] });
  });

  it('chooses the columns among every field, without a chip', async () => {
    const wrapper = make({ customFields });
    expect(await openFilter(wrapper, 'columns')).toEqual(['Plataforma', 'Urgente', 'Módulos', 'Puestos', 'Notas']);
    await pick(wrapper, 'columns', 'Notas');
    expect(lastUpdate(wrapper).columns).toEqual([NOTES]);
    expect(make({ customFields, filters: { sort: 'triage', columns: [NOTES] } }).findAll('[data-part="chip"]')).toHaveLength(0);
  });

  it('offers neither without custom fields', () => {
    const wrapper = make();
    expect(wrapper.find('#filter-field').exists()).toBe(false);
    expect(wrapper.find('#filter-columns').exists()).toBe(false);
  });
});
