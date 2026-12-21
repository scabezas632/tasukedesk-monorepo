// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDisplayTimeZone } from '../../../utils/format';
import { DEFAULT_FILTERS, OPENING_FILTERS } from '../../../utils/ticket-query';
import type { Filters } from '../../../utils/ticket-query';
import InboxFilters from '../InboxFilters.vue';

const A1 = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const TOPIC = '1d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const TEAM = '2d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const base = {
  filters: OPENING_FILTERS,
  view: 'inbox' as const,
  tabs: true,
  topics: [{ id: TOPIC, name: 'Acceso' }],
  teams: [{ id: TEAM, name: 'Mesa de ayuda' }],
  agents: [{ id: A1, displayName: 'Ada Agent' }],
  productPrefix: 'MLS',
  customerName: undefined as string | undefined,
};
/** Each bar is attached to the page (its menus are layers that listen on the document and give the focus back), so it is unmounted after its test. */
const mounted: VueWrapper[] = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});
const make = (props: Record<string, unknown> = {}): VueWrapper => {
  const wrapper: VueWrapper = mount(InboxFilters, { props: { ...base, ...props } as never, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
};
const lastUpdate = (wrapper: VueWrapper): Filters => (wrapper.emitted('update:filters') ?? []).at(-1)?.[0] as Filters;

/** The filters of the line, by id, and what each says. */
const line = (wrapper: VueWrapper): string[] => wrapper.findAll('[data-filter]').map((pill) => pill.attributes('data-filter') ?? '');
const pill = (wrapper: VueWrapper, id: string) => wrapper.get(`[data-filter="${id}"]`);
const said = (wrapper: VueWrapper, id: string): string => pill(wrapper, id).get('[data-part="filter-said"]').text();
const press = async (wrapper: VueWrapper, selector: string): Promise<void> => {
  await wrapper.get(selector).trigger('click');
  await flushPromises();
};
const more = '[data-part="more-filters"]';
/** Opens a filter from its own button, or from «Más filtros» when it is not on the line. */
async function open(wrapper: VueWrapper, id: string): Promise<void> {
  if (!line(wrapper).includes(id)) {
    await press(wrapper, more);
    if (id.startsWith('field:')) await press(wrapper, '[data-more="fields"]');
    await press(wrapper, `[data-more="${id}"]`);
  } else if (!pill(wrapper, id).find('[data-part="menu-panel"]').exists()) await press(wrapper, `[data-filter="${id}"] [data-part="filter-trigger"]`);
}
const choices = (wrapper: VueWrapper, id: string): string[] => pill(wrapper, id).findAll('[data-part="choice"]').map((choice) => choice.text());
/** Opens a filter and checks (or unchecks) the choice that reads `label`. */
async function pick(wrapper: VueWrapper, id: string, label: string, on = true): Promise<void> {
  await open(wrapper, id);
  const choice = pill(wrapper, id).findAll('[data-part="choice"]').find((candidate) => candidate.text() === label);
  await choice!.get('input').setValue(on);
}
const takeOff = (wrapper: VueWrapper, id: string): Promise<void> => press(wrapper, `[data-filter="${id}"] [data-part="filter-clear"]`);

// ADR-0159 §1: one line. The filters used the most have their button there; the rest wait in «Más filtros».
describe('the line of filters', () => {
  it('invites a text or a number with the prefix of the product in use', () => {
    expect(make().get('input[type="search"]').attributes('placeholder')).toBe('Texto o MLS-1042');
  });

  it('holds the assignee, the priority and the topic, with nothing chosen and nothing to clear', () => {
    const wrapper = make();
    expect(line(wrapper)).toEqual(['assignee', 'priority', 'topic']);
    expect(['assignee', 'priority', 'topic'].map((id) => said(wrapper, id))).toEqual(['Asignado', 'Prioridad', 'Tema']);
    expect(wrapper.find('[data-part="filter-clear"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="clear"]').exists()).toBe(false);
  });

  it('says what is chosen on the button of the filter: up to two values by name, then the first and how many more', () => {
    const wrapper = make({ filters: { sort: 'triage', assignees: ['me', 'unassigned'], priorities: ['URGENT', 'HIGH', 'NORMAL'], topicIds: [TOPIC] } });
    expect(said(wrapper, 'assignee')).toBe('Asignado: Yo, Sin asignar');
    expect(said(wrapper, 'priority')).toBe('Prioridad: Urgente +2');
    expect(said(wrapper, 'topic')).toBe('Tema: Acceso');
  });

  it('takes a whole filter off with the × of its button, which names it, and gives the focus back to the button', async () => {
    const wrapper = make({ filters: { sort: 'newest', priorities: ['URGENT', 'HIGH'], sources: ['EMAIL'] } });
    const clear = pill(wrapper, 'priority').get('[data-part="filter-clear"]');
    expect(clear.attributes('aria-label')).toBe('Quitar el filtro Prioridad: Urgente, Alta');
    await takeOff(wrapper, 'priority');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'newest', sources: ['EMAIL'] });
    expect(document.activeElement).toBe(pill(wrapper, 'priority').get('[data-part="filter-trigger"]').element);
  });

  it('names the choices of a filter in full, and wears the mark of a person or a priority beside its word', async () => {
    const wrapper = make();
    await open(wrapper, 'assignee');
    const group = pill(wrapper, 'assignee').get('[role="group"]');
    expect(wrapper.get(`#${group.attributes('aria-labelledby') ?? ''}`).text()).toBe('Asignado a');
    expect(group.findAll('[data-part="mark"]')).toHaveLength(3);
    await open(wrapper, 'priority');
    expect(pill(wrapper, 'priority').findAll('.tape')).toHaveLength(4);
  });

  it('offers to clear the filters only when some are on, and keeps the sort and the columns', async () => {
    const wrapper = make({ filters: { sort: 'priority', statuses: ['OPEN'], number: 'IBU-7', columns: ['f1'] } });
    expect(wrapper.get('[data-part="clear"]').text()).toBe('Limpiar');
    await press(wrapper, '[data-part="clear"]');
    expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, sort: 'priority', columns: ['f1'] });
  });

  it('offers to clear the one status of the board, which has no tabs to change it with', () => {
    expect(make({ tabs: false, filters: { sort: 'triage', statuses: ['OPEN'] } }).find('[data-part="clear"]').exists()).toBe(true);
    expect(make({ filters: { sort: 'triage', statuses: ['OPEN'] } }).find('[data-part="clear"]').exists()).toBe(false);
  });
});

describe('«Más filtros»', () => {
  const tags = [{ id: 'g1', name: 'Riesgo de churn', archived: false }];

  it('lists the other filters by what they are about', async () => {
    const wrapper = make({ tags });
    await press(wrapper, more);
    expect(wrapper.findAll('[data-part="more-group"]').map((group) => [group.get('[data-part="more-heading"]').text(), group.findAll('[data-more]').map((item) => item.text())])).toEqual([
      ['Ticket', ['Canal', 'Equipo', 'Etiqueta']],
      ['Empresa', ['Etiqueta de empresa']],
      ['Fechas', ['Creado', 'Resuelto']],
    ]);
  });

  it('puts the filter pressed on the line, open, and it stays there while it has a value', async () => {
    const wrapper = make({ filters: { sort: 'triage' } });
    await open(wrapper, 'source');
    expect(line(wrapper)).toEqual(['status', 'assignee', 'priority', 'topic', 'source']);
    expect(choices(wrapper, 'source')).toEqual(['Widget', 'Correo', 'API', 'Solicitud interna']);
    expect(pill(wrapper, 'source').element.contains(document.activeElement)).toBe(true);
    await pick(wrapper, 'source', 'Correo');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', sources: ['EMAIL'] });
    await wrapper.setProps({ filters: { sort: 'triage', sources: ['EMAIL'] } });
    await press(wrapper, '[data-filter="source"] [data-part="filter-trigger"]');
    expect(said(wrapper, 'source')).toBe('Canal: Correo');
  });

  it('takes it back when it closes with nothing chosen, and gives the focus back to «Más filtros»', async () => {
    const wrapper = make();
    await open(wrapper, 'team');
    await pill(wrapper, 'team').get('[data-part="menu-panel"]').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(line(wrapper)).not.toContain('team');
    expect(document.activeElement).toBe(wrapper.get(more).element);
  });

  it('gives the focus back to «Más filtros» when the × takes one of its filters off the line', async () => {
    const wrapper = make({ filters: { sort: 'triage', teamIds: [TEAM] } });
    expect(said(wrapper, 'team')).toBe('Equipo: Mesa de ayuda');
    await takeOff(wrapper, 'team');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
    expect(document.activeElement).toBe(wrapper.get(more).element);
  });
});

// ADR-0159 §2: the tabs of the table say the status; the line says it only when no tab does.
describe('the status on the line', () => {
  it('is not there while a tab says it, nor when the board shows every status', () => {
    expect(line(make({ filters: { sort: 'triage', statuses: ['SOLVED'] } }))).not.toContain('status');
    expect(line(make({ tabs: false, filters: DEFAULT_FILTERS }))).not.toContain('status');
    expect(line(make({ tabs: false }))).not.toContain('status');
  });

  it('is there with several that are no tab, and its × goes back to «Activos»', async () => {
    const wrapper = make({ filters: { sort: 'triage', statuses: ['NEW', 'SOLVED'] } });
    expect(said(wrapper, 'status')).toBe('Estado: Nuevo, Resuelto');
    expect(pill(wrapper, 'status').find('[data-part="filter-trigger"]').exists()).toBe(false);
    await takeOff(wrapper, 'status');
    expect(lastUpdate(wrapper)).toEqual(OPENING_FILTERS);
  });

  it('is there when the table lists every status, unless a number or a customer is what asks for them all', () => {
    expect(said(make({ filters: { sort: 'triage', priorities: ['LOW'] } }), 'status')).toBe('Estado: Todos los estados');
    expect(line(make({ filters: { sort: 'triage', number: 'IBU-7' } }))).not.toContain('status');
    expect(line(make({ filters: { sort: 'triage', contactId: A1 } }))).not.toContain('status');
  });

  it('is there over the board, which has no tabs, and its × brings every column back', async () => {
    const wrapper = make({ tabs: false, filters: { sort: 'triage', statuses: ['NEW'], priorities: ['LOW'] } });
    expect(said(wrapper, 'status')).toBe('Estado: Nuevo');
    await takeOff(wrapper, 'status');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', priorities: ['LOW'], statuses: OPENING_FILTERS.statuses });
  });
});

// ADR-0032 (updated): "other tickets of this customer" opens the inbox filtered by customer, named by the name the rows show, never by address.
describe('the customer of the history', () => {
  const CUSTOMER = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';

  it('is on the line by their name, with no other trace of them, and as "this customer" until it is known', () => {
    const wrapper = make({ filters: { sort: 'newest', contactId: CUSTOMER }, customerName: 'Jane Customer' });
    expect(said(wrapper, 'customer')).toBe('Cliente: Jane Customer');
    expect(wrapper.html()).not.toContain(CUSTOMER);
    expect(said(make({ filters: { sort: 'newest', contactId: CUSTOMER } }), 'customer')).toBe('Cliente: este cliente');
  });

  it('goes off with its ×, keeping the rest of the filters and the sort', async () => {
    const wrapper = make({ filters: { sort: 'oldest', contactId: CUSTOMER, statuses: ['OPEN'] }, customerName: 'Jane Customer' });
    await takeOff(wrapper, 'customer');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'oldest', statuses: ['OPEN'] });
  });

  it('clears with the other filters', async () => {
    const wrapper = make({ filters: { sort: 'priority', contactId: CUSTOMER }, customerName: 'Jane Customer' });
    await press(wrapper, '[data-part="clear"]');
    expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, sort: 'priority' });
  });
});

describe('the values of the filters', () => {
  // ADR-0134 §3: «Yo» and «Sin asignar» keep their place; the agents follow by name, without the logged-in one, whom «Yo» stands for.
  it('lists the other agents by name after «Yo» and «Sin asignar», and not the logged-in agent again', async () => {
    const agents = [{ id: 'z', displayName: 'Zoe' }, { id: A1, displayName: 'Marta Me' }, { id: 'b', displayName: 'Abel' }];
    const wrapper = make({ agents, meId: A1 });
    await open(wrapper, 'assignee');
    expect(choices(wrapper, 'assignee')).toEqual(['Yo', 'Sin asignar', 'Abel', 'Zoe']);
  });

  it('still names the logged-in agent on the button when the address holds their id', () => {
    expect(said(make({ agents: [{ id: A1, displayName: 'Marta Me' }], meId: A1, filters: { sort: 'newest', assignees: [A1] } }), 'assignee')).toBe('Asignado: Marta Me');
  });

  it('mixes me, unassigned and agents at will, in the order of the choices', async () => {
    const wrapper = make({ filters: { sort: 'triage', assignees: [A1] } });
    await pick(wrapper, 'assignee', 'Sin asignar');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', assignees: ['unassigned', A1] });
  });

  it('keeps a value it has no choice for (an agent no longer listed) when another one is chosen', async () => {
    const wrapper = make({ agents: [], filters: { sort: 'triage', assignees: [A1] } });
    expect(said(wrapper, 'assignee')).toBe('Asignado: —');
    await pick(wrapper, 'assignee', 'Yo');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', assignees: ['me', A1] });
  });

  it('leaves the assignee out of the views that are about the assignee', () => {
    expect(line(make({ view: 'assigned' }))).toEqual(['priority', 'topic']);
    expect(line(make({ view: 'unassigned' }))).toEqual(['priority', 'topic']);
    expect(line(make({ view: 'discarded', tabs: false, filters: DEFAULT_FILTERS }))).toEqual(['assignee', 'priority', 'topic']);
  });

  it('combines several values of several filters, and takes a filter off with its last value', async () => {
    const wrapper = make({ filters: { sort: 'triage', priorities: ['URGENT'], topicIds: [TOPIC] } });
    await pick(wrapper, 'priority', 'Alta');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', priorities: ['URGENT', 'HIGH'], topicIds: [TOPIC] });
    await pick(wrapper, 'priority', 'Urgente', false);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [TOPIC] });
  });

  it('stops at the most values the API takes: the other choices wait, disabled', async () => {
    const agents = Array.from({ length: 25 }, (_, index) => ({ id: `agent-${String(index).padStart(2, '0')}`, displayName: `Agent ${String(index).padStart(2, '0')}` }));
    const wrapper = make({ agents, filters: { sort: 'triage', assignees: agents.slice(0, 20).map((agent) => agent.id) } });
    await open(wrapper, 'assignee');
    expect(pill(wrapper, 'assignee').findAll('input:disabled')).toHaveLength(7);
    expect(pill(wrapper, 'assignee').findAll('input:checked:disabled')).toHaveLength(0);
  });
});

describe('the search', () => {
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

    it('keeps the text of the search in the box, which has a button that ends it', async () => {
      const wrapper = make({ searchText: 'factura' });
      expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('factura');
      expect(wrapper.find('[data-filter]').attributes('data-filter')).toBe('assignee'); // the text is in the box: no filter repeats it
      const end = wrapper.get('[data-part="search-clear"]');
      expect(end.attributes('aria-label')).toBe('Borrar la búsqueda');
      await end.trigger('click');
      expect(wrapper.emitted('search')).toEqual([[undefined]]);
      expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('');
      expect(document.activeElement).toBe(wrapper.get('input[type="search"]').element);
    });

    it('has nothing to clear while the box is empty, and takes off what was only typed without asking for anything', async () => {
      const wrapper = make();
      expect(wrapper.find('[data-part="search-clear"]').exists()).toBe(false);
      await wrapper.get('input[type="search"]').setValue('fac');
      await wrapper.get('[data-part="search-clear"]').trigger('click');
      expect(wrapper.emitted('search')).toBeUndefined();
      expect(wrapper.emitted('update:filters')).toBeUndefined();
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

});

// ADR-0042: a topic of the tree can bring its subtopics into the filter; the choices are the paths of the active topics.
describe('filtering by a topic with its subtopics', () => {
  const PARENT = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const LEAF = '4d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const topics = [
    { id: PARENT, name: 'Aplicación Mobile', hasChildren: true },
    { id: LEAF, name: 'Aplicación Mobile › Problema de Login', hasChildren: false },
  ];
  const box = (wrapper: VueWrapper) => wrapper.find('[data-part="subtopics"] input[type="checkbox"]');

  it('offers to include the subtopics only for a chosen topic that has some', async () => {
    const offers = async (topicIds: string[]): Promise<boolean> => {
      const wrapper = make({ topics, filters: { sort: 'triage', ...(topicIds.length === 0 ? {} : { topicIds }) } });
      await open(wrapper, 'topic');
      return box(wrapper).exists();
    };
    expect(await offers([])).toBe(false);
    expect(await offers([LEAF])).toBe(false);
    expect(await offers([PARENT])).toBe(true);
    expect(await offers([LEAF, PARENT])).toBe(true);
  });

  it('turns the subtopics on and off, and the button says so', async () => {
    const wrapper = make({ topics, filters: { sort: 'triage', topicIds: [PARENT] } });
    await open(wrapper, 'topic');
    await box(wrapper).setValue(true);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [PARENT], topicScope: 'subtree' });
    await wrapper.setProps({ filters: { sort: 'triage', topicIds: [PARENT], topicScope: 'subtree' } });
    expect(said(wrapper, 'topic')).toBe('Tema: Aplicación Mobile (con subtemas)');
    await box(wrapper).setValue(false);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [PARENT] });
  });

  it('drops the subtopics with the last topic that has some', async () => {
    const wrapper = make({ topics, filters: { sort: 'triage', topicIds: [PARENT, LEAF], topicScope: 'subtree' } });
    await pick(wrapper, 'topic', 'Aplicación Mobile', false);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', topicIds: [LEAF] });
  });
});

// ADR-0058 §4, ADR-0159 §1: two buttons that stay pressed, each with how many tickets it would list; the order stays the one the API gives the sort.
describe('«Vencidos» and «En riesgo»', () => {
  const button = (wrapper: VueWrapper, key: string) => wrapper.get(`[data-sla="${key}"]`);

  it('say how many tickets each lists, once it is known', async () => {
    const wrapper = make();
    expect(button(wrapper, 'breached').text()).toBe('Vencidos');
    await wrapper.setProps({ slaCounts: { breached: { count: 3, capped: false }, atRisk: { count: 100, capped: true } } });
    expect(button(wrapper, 'breached').get('[data-part="sla-count"]').text()).toBe('3');
    expect(button(wrapper, 'atRisk').text()).toContain('En riesgo');
    expect(button(wrapper, 'atRisk').get('[data-part="sla-count"]').text()).toBe('100+');
  });

  it('turn on and off, each on its own, without touching the sort', async () => {
    const wrapper = make({ filters: { sort: 'triage', atRisk: true } });
    expect(['breached', 'atRisk'].map((key) => button(wrapper, key).attributes('aria-pressed'))).toEqual(['false', 'true']);
    await button(wrapper, 'breached').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', atRisk: true, breached: true });
    await button(wrapper, 'atRisk').trigger('click');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
  });

  it('are not offered on the discarded list, where no clock runs', () => {
    expect(make({ view: 'discarded', tabs: false, filters: DEFAULT_FILTERS }).find('[data-sla]').exists()).toBe(false);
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
  const day = (wrapper: VueWrapper, value: string): Promise<void> => press(wrapper, `[data-day="${value}"]`);

  it('turns the days picked into instants of the zone of the agent, the last day included, and says the range on the button', async () => {
    setDisplayTimeZone('America/Santiago');
    const wrapper = make({ filters: { sort: 'triage' } });
    await open(wrapper, 'created');
    expect(document.activeElement?.getAttribute('data-day')).toBe('2026-11-20');
    await day(wrapper, '2026-11-01');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', createdFrom: '2026-11-01T03:00:00.000Z' });

    const ranged = make({ filters: { sort: 'triage', createdFrom: '2026-11-01T03:00:00.000Z', createdTo: '2026-12-01T03:00:00.000Z', solvedTo: '2026-12-01T03:00:00.000Z' } });
    expect(said(ranged, 'created')).toBe('Creado: 1 nov 2026 – 30 nov 2026');
    expect(said(ranged, 'solved')).toBe('Resuelto: hasta 30 nov 2026');
  });

  it('keeps a start alone as a range with no end, open for its last day, and closes with it', async () => {
    setDisplayTimeZone('UTC');
    const wrapper = make({ filters: { sort: 'triage' } });
    await open(wrapper, 'created');
    await day(wrapper, '2026-11-10');
    await wrapper.setProps({ filters: { sort: 'triage', createdFrom: '2026-11-10T00:00:00.000Z' } });
    expect(said(wrapper, 'created')).toBe('Creado: desde 10 nov 2026');
    await day(wrapper, '2026-11-25');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', createdFrom: '2026-11-10T00:00:00.000Z', createdTo: '2026-11-26T00:00:00.000Z' });
    expect(wrapper.find('[data-part="calendar"]').exists()).toBe(false);
  });

  it('takes a whole range off with the × of its button, or with «Limpiar» in the calendar', async () => {
    setDisplayTimeZone('UTC');
    const wrapper = make({ filters: { sort: 'triage', createdFrom: '2026-11-01T00:00:00.000Z', createdTo: '2026-12-01T00:00:00.000Z' } });
    await open(wrapper, 'created');
    await press(wrapper, '[data-part="calendar-clear"]');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
    await takeOff(wrapper, 'created');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
  });
});

// ADR-0091 §4: the tags of the ticket and those of its company are two filters, each of several values; an archived tag stays a choice (tickets keep it), marked.
describe('the tag filters', () => {
  const CHURN = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const OLD = '4d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  const tags = [{ id: CHURN, name: 'Riesgo de churn', archived: false }, { id: OLD, name: 'Migración', archived: true }];

  it('offer every tag of the catalog, an archived one marked, and filter by the tags of the ticket and of its company apart', async () => {
    const wrapper = make({ tags, filters: { sort: 'triage', tagIds: [CHURN] } });
    expect(said(wrapper, 'tag')).toBe('Etiqueta: Riesgo de churn');
    await pick(wrapper, 'tag', 'Migración (archivada)');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', tagIds: [CHURN, OLD] });
    await pick(wrapper, 'companyTag', 'Riesgo de churn');
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', tagIds: [CHURN], companyTagIds: [CHURN] });
  });

  it('are not offered by a product without tags', async () => {
    const wrapper = make();
    await press(wrapper, more);
    expect(wrapper.find('[data-more="tag"]').exists()).toBe(false);
    expect(wrapper.find('[data-more="companyTag"]').exists()).toBe(false);
  });
});

// ADR-0118 §10, Q9: a field of the product, then its value by type. Each field with a value has a button of its own on the line.
describe('the custom field filters', () => {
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

  it('lists every field but a TEXT one behind «Campo personalizado», with the way back', async () => {
    const wrapper = make({ customFields });
    await press(wrapper, more);
    await press(wrapper, '[data-more="fields"]');
    expect(wrapper.findAll('[data-more]').map((item) => item.text())).toEqual(['Plataforma', 'Urgente', 'Módulos', 'Puestos']);
    expect(document.activeElement).toBe(wrapper.get('[data-part="more-back"]').element);
    await press(wrapper, '[data-part="more-back"]');
    expect(wrapper.findAll('[data-more]').map((item) => item.text())).toContain('Campo personalizado');
    expect(document.activeElement).toBe(wrapper.get('[data-more="fields"]').element);
  });

  it('sets one value on a SELECT or a CHECKBOX and closes, and any of the options of a MULTI_SELECT', async () => {
    const wrapper = make({ customFields });
    await pick(wrapper, `field:${PLATFORM}`, 'App móvil');
    expect(lastUpdate(wrapper).customFields).toEqual([{ fieldId: PLATFORM, op: 'is', value: 'app' }]);
    await flushPromises();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    await open(wrapper, `field:${URGENT}`);
    expect(choices(wrapper, `field:${URGENT}`)).toEqual(['Sí', 'No']);
    await pick(wrapper, `field:${MODULES}`, 'Facturación');
    expect(lastUpdate(wrapper).customFields).toEqual([{ fieldId: MODULES, op: 'includes', value: 'billing' }]);
  });

  it('takes from and to on a NUMBER, each on its own, and goes off with the last one', async () => {
    const wrapper = make({ customFields, filters: { sort: 'triage', customFields: [{ fieldId: SEATS, op: 'gte', value: '10' }] } });
    expect(said(wrapper, `field:${SEATS}`)).toBe('Puestos: desde 10');
    await open(wrapper, `field:${SEATS}`);
    await wrapper.get('[data-part="bound-to"]').setValue('20');
    expect(lastUpdate(wrapper).customFields).toEqual([{ fieldId: SEATS, op: 'gte', value: '10' }, { fieldId: SEATS, op: 'lte', value: '20' }]);
    await wrapper.get('[data-part="bound-from"]').setValue('');
    expect(lastUpdate(wrapper)).not.toHaveProperty('customFields');
  });

  it('has a button per field with a value, whose × takes only that field off', async () => {
    const filters = { sort: 'triage' as const, customFields: [{ fieldId: PLATFORM, op: 'is' as const, value: 'app' }, { fieldId: SEATS, op: 'gte' as const, value: '10' }] };
    const wrapper = make({ customFields, filters });
    expect(said(wrapper, `field:${PLATFORM}`)).toBe('Plataforma: App móvil');
    await takeOff(wrapper, `field:${PLATFORM}`);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage', customFields: [{ fieldId: SEATS, op: 'gte', value: '10' }] });
  });

  it('still says a clause while the catalog is not known, and lets it go', async () => {
    const wrapper = make({ filters: { sort: 'triage', customFields: [{ fieldId: PLATFORM, op: 'is', value: 'app' }] } });
    expect(said(wrapper, `field:${PLATFORM}`)).toBe('Campo personalizado: app');
    await takeOff(wrapper, `field:${PLATFORM}`);
    expect(lastUpdate(wrapper)).toEqual({ sort: 'triage' });
  });
});

// ADR-0159 §5: beside an open ticket and on a phone the filters wait behind «Filtros», in a sheet, whatever does not fit the line.
describe('the sheet of filters', () => {
  const ORDERS = [
    { value: 'triage', label: 'Prioridad: urgente primero' },
    { value: 'subject-desc', label: 'Asunto: de la Z a la A' },
  ];
  const toggle = '[data-part="toggle"]';
  const row = (wrapper: VueWrapper, id: string) => wrapper.get(`[data-row="${id}"]`);
  const rows = (wrapper: VueWrapper): string[] => wrapper.findAll('[data-row]').map((one) => one.text());
  const opened = async (props: Record<string, unknown> = {}): Promise<VueWrapper> => {
    const wrapper = make(props);
    await press(wrapper, toggle);
    return wrapper;
  };

  it('opens from «Filtros», which says how many filters it holds that are on, and not those in sight beside it', () => {
    const filters = { sort: 'triage', priorities: ['LOW', 'HIGH'], sources: ['EMAIL'], breached: true, number: 'IBU-7' };
    const button = make({ filters }).get(toggle);
    expect(button.get('[data-part="toggle-count"]').text()).toBe('2');
    expect(button.attributes('aria-haspopup')).toBe('dialog');
    expect(make().get(toggle).find('[data-part="toggle-count"]').exists()).toBe(false);
  });

  it('lists every filter with its value, and the order only where the page asks for it', async () => {
    const wrapper = await opened({ filters: { sort: 'triage', priorities: ['URGENT', 'HIGH', 'LOW'] }, tabs: false, order: { sort: 'triage', options: ORDERS } });
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(true);
    expect(rows(wrapper)).toEqual([
      expect.stringMatching(/^Orden.*Prioridad: urgente primero$/),
      expect.stringMatching(/^Asignado.*Cualquiera$/),
      expect.stringMatching(/^Prioridad.*Urgente, Alta, Baja$/),
      expect.stringMatching(/^Tema.*Cualquiera$/),
      expect.stringMatching(/^Canal.*Cualquiera$/),
      expect.stringMatching(/^Equipo.*Cualquiera$/),
      expect.stringMatching(/^Creado.*Cualquier fecha$/),
      expect.stringMatching(/^Resuelto.*Cualquier fecha$/),
    ]);
    expect((await opened()).find('[data-row="sort"]').exists()).toBe(false);
  });

  it('opens the choices of a row in its place, applies each one at once, and goes back to its row', async () => {
    const wrapper = await opened();
    await press(wrapper, '[data-row="priority"] button');
    expect(wrapper.get('dialog h2').text()).toBe('Prioridad');
    expect(wrapper.find('[data-row]').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get('[data-part="sheet-back"]').element);
    await wrapper.findAll('dialog [data-part="choice"]')[1]!.get('input').setValue(true);
    expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, priorities: ['HIGH'] });
    await press(wrapper, '[data-part="sheet-back"]');
    expect(wrapper.get('dialog h2').text()).toBe('Filtros');
    expect(document.activeElement).toBe(row(wrapper, 'priority').get('button').element);
  });

  it('orders the list from its row', async () => {
    const wrapper = await opened({ order: { sort: 'triage', options: ORDERS } });
    await press(wrapper, '[data-row="sort"] button');
    await wrapper.findAll('dialog [data-part="choice"]')[1]!.get('input').setValue(true);
    expect(lastUpdate(wrapper)).toEqual({ ...OPENING_FILTERS, sort: 'subject-desc' });
  });

  it('takes a filter with nothing to choose off from its own row', async () => {
    const wrapper = await opened({ tabs: false, filters: { sort: 'triage', statuses: ['NEW'] } });
    expect(row(wrapper, 'status').text()).toContain('Nuevo');
    await press(wrapper, '[data-row="status"] button');
    expect(lastUpdate(wrapper)).toEqual(OPENING_FILTERS);
  });

  it('clears every filter and stays, and closes with «Ver tickets»', async () => {
    const wrapper = await opened({ filters: { sort: 'triage', priorities: ['LOW'] } });
    await press(wrapper, '[data-part="sheet-clear"]');
    expect(lastUpdate(wrapper)).toEqual(OPENING_FILTERS);
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(true);
    const show = wrapper.get('[data-part="sheet-show"]');
    expect(show.text()).toBe('Ver tickets');
    await show.trigger('click');
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(false);
  });
});
