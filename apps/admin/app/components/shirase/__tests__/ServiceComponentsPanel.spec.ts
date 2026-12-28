// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServiceCatalog } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { CatalogOutcome, SubmitCatalog } from '../../../composables/useServiceCatalog';
import ServiceComponentsPanel from '../ServiceComponentsPanel.vue';

const ibuilder = { kind: 'PRODUCT_GROUP' as const, id: 'w1', name: 'iBuilder', products: ['Mesa de Ayuda', 'Tecnología'] };
const agilice = { kind: 'PRODUCT' as const, id: 'w2', name: 'Agilice', products: ['Soporte Agilice'] };
const only = (...widgets: (typeof ibuilder | typeof agilice)[]) => ({ kind: 'SOME' as const, widgets: widgets.map(({ kind, id }) => ({ kind, id })) });
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const catalog: ServiceCatalog = {
  widgets: [ibuilder, agilice],
  groups: [
    { id: 'g1', name: 'iBuilder', state: 'DOWN', visibility: only(ibuilder), onStatusPage: false, components: [{ id: 'c1', name: 'Ingreso', description: 'La web y la app', state: 'DOWN' }, { id: 'c2', name: 'Asistencia', state: 'OPERATIONAL' }] },
    { id: 'g2', name: 'IConstruye', state: 'OPERATIONAL', visibility: { kind: 'ALL' }, onStatusPage: false, components: [] },
  ],
  components: [{ id: 'c3', name: 'Correo', state: 'DEGRADED', visibility: only() }],
  ungroupedOnStatusPage: false,
};
const empty: ServiceCatalog = { ...catalog, groups: [], components: [] };
const copy = es.shirase.components;
const ok: CatalogOutcome = { ok: true };

function make(options: { catalog?: ServiceCatalog; administers?: boolean; outcome?: CatalogOutcome } = {}) {
  const submit = vi.fn<SubmitCatalog>(() => Promise.resolve(options.outcome ?? ok));
  const wrapper = mount(ServiceComponentsPanel, { props: { catalog: options.catalog ?? catalog, administers: options.administers ?? true, submit }, global: { stubs: { NuxtLink } }, attachTo: document.body });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
afterEach(() => {
  document.body.innerHTML = '';
});

const group = (wrapper: W, name: string) => wrapper.findAll('[data-part="group"]').find((card) => card.get('h2').text() === name)!;
const component = (wrapper: W, name: string) => wrapper.findAll('[data-part="component"]').find((row) => row.get('[data-part="component-name"]').text() === name)!;
const dialog = (wrapper: W) => wrapper.findAll('dialog').find((found) => (found.element as HTMLDialogElement).open)!;
const send = async (wrapper: W) => {
  await dialog(wrapper).get('form').trigger('submit');
  await flushPromises();
};
const type = (wrapper: W, value: string) => dialog(wrapper).get('input.field__control').setValue(value);
const radio = (wrapper: W, value: 'SOME' | 'ALL') => dialog(wrapper).get(`input[type="radio"][value="${value}"]`);
const tick = (wrapper: W, name: string) => dialog(wrapper).findAll('[data-part="widget"]').find((row) => row.text().includes(name))!.get('input');
const pick = async (wrapper: W, row: ReturnType<typeof component>, menu: string, part: string) => {
  await row.get(`[data-part="${menu}"]`).trigger('click');
  await row.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the components of an organization', () => {
  it('shows one card per group in order, then those without a group, saying where each is seen', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('section h2').map((title) => title.text())).toEqual(['iBuilder', 'IConstruye', copy.ungrouped]);
    expect(group(wrapper, 'iBuilder').get('[data-part="seen-in"]').text()).toBe('Se ve en: Widget iBuilder');
    expect(group(wrapper, 'IConstruye').get('[data-part="seen-in"]').text()).toBe('Se ve en: todos los widgets');
    expect(component(wrapper, 'Correo').get('[data-part="seen-in"]').text()).toBe('No se ve en ningún widget. Elige dónde mostrarlo.');
    expect(component(wrapper, 'Ingreso').text()).toContain('La web y la app');
  });

  it('says the state of each group and component in words', () => {
    const { wrapper } = make();
    expect(group(wrapper, 'iBuilder').get('header [data-part="impact"]').text()).toBe('Caído');
    expect(component(wrapper, 'Asistencia').get('[data-part="impact"]').text()).toBe('Operativo');
    expect(component(wrapper, 'Correo').get('[data-part="impact"]').text()).toBe('Con problemas');
  });

  it('names a stored widget that is no longer listed as not available', () => {
    const { wrapper } = make({ catalog: { ...catalog, widgets: [agilice] } });
    expect(group(wrapper, 'iBuilder').get('[data-part="seen-in"]').text()).toBe('Se ve en: Widget no disponible');
  });

  it('explains what a component is when there is nothing yet, with both ways to start', () => {
    const { wrapper } = make({ catalog: empty });
    expect(wrapper.text()).toContain('Ingreso, Compras, Facturación');
    expect(wrapper.text()).toContain('entre 5 y 10');
    expect(wrapper.find('[data-part="new-group"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="add-component"]').exists()).toBe(true);
  });

  it('lets only the administrator of the organization change anything, and says who can', () => {
    for (const shown of [catalog, empty]) {
      const { wrapper } = make({ catalog: shown, administers: false });
      expect(wrapper.get('[data-part="read-only"]').text()).toBe(copy.readOnly);
      expect(wrapper.findAll('button').filter((button) => button.element.closest('dialog') === null)).toEqual([]);
      wrapper.unmount();
    }
    expect(component(make({ administers: false }).wrapper, 'Correo').get('[data-part="seen-in"]').text()).toBe('No se ve en ningún widget.'); // nothing they could choose
    expect(make().wrapper.find('[data-part="read-only"]').exists()).toBe(false);
  });
});

// ADR-0173 §8: a page that is on is one more place where what is in the group is seen, by whoever has its link.
describe('with public pages that are on', () => {
  const withPages = (over: Partial<ServiceCatalog> = {}): ServiceCatalog => ({ ...catalog, groups: catalog.groups.map((entry) => ({ ...entry, onStatusPage: true })), ungroupedOnStatusPage: true, ...over });
  const line = (found: ReturnType<typeof group>) => found.get('[data-part="seen-in"]');

  it('says it beside the widgets, and leads to the pages', () => {
    const { wrapper } = make({ catalog: withPages(), administers: false });
    expect(line(group(wrapper, 'iBuilder')).text()).toBe('Se ve en: Widget iBuilder y página de estado');
    expect(line(group(wrapper, 'IConstruye')).text()).toBe('Se ve en: todos los widgets y página de estado');
    expect(line(group(wrapper, 'iBuilder')).get('a').attributes('href')).toBe('/shirase/status-page');
    expect(line(group(wrapper, 'iBuilder')).get('a').text()).toBe('página de estado');
  });

  it('does not warn about what only a page shows', () => {
    const { wrapper } = make({ catalog: withPages({ groups: [{ ...catalog.groups[0]!, visibility: only(), onStatusPage: true }] }) });
    expect(line(group(wrapper, 'iBuilder')).text()).toBe('Se ve en: página de estado');
    expect(line(component(wrapper, 'Correo')).text()).toBe('Se ve en: página de estado general');
    expect(line(component(wrapper, 'Correo')).classes()).not.toContain('seen--none');
  });

  it('says in the dialog of a group that whoever has the link sees it in its page, with its widgets asked or not, only while that page is on', async () => {
    const said = async (given: ServiceCatalog) => {
      const { wrapper } = make({ catalog: given });
      await pick(wrapper, group(wrapper, 'iBuilder'), 'group-menu', 'edit-group');
      const sentence = dialog(wrapper).find('[data-part="status-page"]');
      return sentence.exists() ? sentence.text() : undefined;
    };
    const words = 'En su página de estado lo ve cualquiera con el enlace.';
    expect([await said(withPages()), await said(withPages({ widgets: [] })), await said(catalog)]).toEqual([words, words, undefined]);
    const { wrapper } = make({ catalog: withPages() });
    await wrapper.get('[data-part="new-group"]').trigger('click');
    expect(dialog(wrapper).find('[data-part="status-page"]').exists()).toBe(false);
  });

  it('says in the dialog of a component where it will be seen, and warns when that is new', async () => {
    const { wrapper } = make({ catalog: withPages({ groups: [catalog.groups[0]!, { ...catalog.groups[1]!, visibility: only(ibuilder), onStatusPage: true }] }) });
    const sentence = () => dialog(wrapper).get('[data-part="audience-sentence"]').text();
    const warns = () => dialog(wrapper).find('[data-part="widens"]').exists();
    await pick(wrapper, component(wrapper, 'Ingreso'), 'component-menu', 'edit-component');
    expect([sentence(), warns()]).toEqual(['Se verá donde se ve su grupo.', false]);
    await dialog(wrapper).get('select').setValue('g2');
    expect([sentence(), warns()]).toEqual(['Se verá donde se ve su grupo, también en su página de estado.', true]);
    await dialog(wrapper).get('select').setValue('');
    expect([dialog(wrapper).get('[data-part="general-page"]').text(), warns()]).toEqual(['En la página de estado general lo verá cualquiera.', true]);
    await wrapper.setProps({ catalog });
    expect([dialog(wrapper).find('[data-part="general-page"]').exists(), warns()]).toEqual([false, false]);
  });
});

describe('reordering', () => {
  it('offers «Editar grupo» in the menu too, for the screens where the button does not fit', async () => {
    const { wrapper } = make();
    await pick(wrapper, group(wrapper, 'IConstruye'), 'group-menu', 'edit-group-item');
    expect((dialog(wrapper).get('input.field__control').element as HTMLInputElement).value).toBe('IConstruye');
  });

  it('moves a group or a component a place from its menu, offering only the moves there are, and says where it went', async () => {
    const { wrapper, submit } = make();
    await component(wrapper, 'Ingreso').get('[data-part="component-menu"]').trigger('click');
    expect(component(wrapper, 'Ingreso').find('[data-part="move-up"]').exists()).toBe(false);
    await component(wrapper, 'Ingreso').get('[data-part="move-down"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenLastCalledWith({ kind: 'component.order', groupId: 'g1', componentIds: ['c2', 'c1'] });
    expect(wrapper.get('[data-part="moved"]').text()).toBe('«Ingreso» pasó al lugar 2 de 2.');
    await pick(wrapper, group(wrapper, 'IConstruye'), 'group-menu', 'move-up');
    expect(submit).toHaveBeenLastCalledWith({ kind: 'group.order', groupIds: ['g2', 'g1'] });
  });

  it('says why a new order was refused', async () => {
    const { wrapper } = make({ outcome: { ok: false, code: 'INVALID_SERVICE_CATALOG_DATA' } });
    await pick(wrapper, component(wrapper, 'Ingreso'), 'component-menu', 'move-down');
    expect(wrapper.get('[data-part="notice"]').text()).toBe(es.errors.INVALID_SERVICE_CATALOG_DATA);
    expect(wrapper.get('[data-part="moved"]').text()).toBe('');
  });
});

describe('the dialog of a group', () => {
  const openNew = async (wrapper: W) => {
    await wrapper.get('[data-part="new-group"]').trigger('click');
    await flushPromises();
  };

  it('asks who finds out with nothing preselected, and says beside the question what is missing', async () => {
    const { wrapper, submit } = make();
    await openNew(wrapper);
    expect(dialog(wrapper).get('legend').text()).toBe('¿Quién se entera cuando algo de aquí falla?');
    expect(dialog(wrapper).findAll('input:checked')).toHaveLength(0);
    await type(wrapper, 'Agilice');
    await send(wrapper);
    expect(dialog(wrapper).get('[data-part="choice-error"]').text()).toBe(copy.audience.choose);
    await radio(wrapper, 'SOME').setValue();
    expect(dialog(wrapper).findAll('[data-part="widget"]').map((row) => row.text())).toEqual(['Widget iBuilderMesa de Ayuda, Tecnología', 'Widget AgiliceSoporte Agilice']);
    await send(wrapper);
    expect(dialog(wrapper).get('[data-part="choice-error"]').text()).toBe(copy.audience.pickWidget);
    expect(submit).not.toHaveBeenCalled();
    await tick(wrapper, 'Agilice').setValue(true);
    await send(wrapper);
    expect(submit).toHaveBeenCalledWith({ kind: 'group.add', body: { name: 'Agilice', visibility: only(agilice) } });
    expect(dialog(wrapper)).toBeUndefined();
  });

  it('offers every widget, those added later too', async () => {
    const { wrapper, submit } = make();
    await openNew(wrapper);
    expect(dialog(wrapper).text()).toContain('También los que agregues después.');
    await type(wrapper, 'Todo');
    await radio(wrapper, 'ALL').setValue();
    await send(wrapper);
    expect(submit).toHaveBeenCalledWith({ kind: 'group.add', body: { name: 'Todo', visibility: { kind: 'ALL' } } });
  });

  it.each([
    [[agilice], 'Lo verán los clientes de Widget Agilice.'],
    [[], copy.audience.none],
  ])('asks nothing and sends no visibility with %s', async (widgets, sentence) => {
    const { wrapper, submit } = make({ catalog: { ...catalog, widgets } });
    await openNew(wrapper);
    expect(dialog(wrapper).find('fieldset').exists()).toBe(false);
    expect(dialog(wrapper).get('[data-part="audience-sentence"]').text()).toBe(sentence);
    await type(wrapper, 'Nuevo');
    await send(wrapper);
    expect(submit).toHaveBeenCalledWith({ kind: 'group.add', body: { name: 'Nuevo' } });
  });

  it('always sends the visibility of an edited group, and keeps a widget that is gone until it is unticked', async () => {
    const { wrapper, submit } = make({ catalog: { ...catalog, widgets: [agilice] } });
    await group(wrapper, 'iBuilder').get('[data-part="edit-group"]').trigger('click');
    await flushPromises();
    expect(tick(wrapper, 'Widget no disponible').element.checked).toBe(true);
    await send(wrapper);
    expect(submit).toHaveBeenLastCalledWith({ kind: 'group.change', id: 'g1', body: { name: 'iBuilder', visibility: only(ibuilder) } });
    await group(wrapper, 'iBuilder').get('[data-part="edit-group"]').trigger('click');
    await flushPromises();
    await tick(wrapper, 'Widget no disponible').setValue(false);
    await tick(wrapper, 'Agilice').setValue(true);
    expect(dialog(wrapper).get('[data-part="audience-adds"]').text()).toBe(copy.audience.adds);
    await send(wrapper);
    expect(submit).toHaveBeenLastCalledWith({ kind: 'group.change', id: 'g1', body: { name: 'iBuilder', visibility: only(agilice) } });
  });

  it('renames one that nobody sees without asking who sees it', async () => {
    const { wrapper, submit } = make({ catalog: { ...catalog, groups: [{ ...catalog.groups[1]!, visibility: only() }] } });
    await group(wrapper, 'IConstruye').get('[data-part="edit-group"]').trigger('click');
    await flushPromises();
    await type(wrapper, 'Compras');
    await send(wrapper);
    expect(submit).toHaveBeenCalledWith({ kind: 'group.change', id: 'g2', body: { name: 'Compras', visibility: only() } });
  });

  // Another widget was configured after the page was read: the API asks for a choice this dialog did not offer.
  it('says that it needs a choice even when the dialog had nothing to choose, and asks once the widgets are read again', async () => {
    const { wrapper } = make({ catalog: { ...catalog, widgets: [agilice] }, outcome: { ok: false, code: 'VISIBILITY_REQUIRED' } });
    await openNew(wrapper);
    await type(wrapper, 'Nuevo');
    await send(wrapper);
    expect(dialog(wrapper).get('.notice').text()).toBe(es.errors.VISIBILITY_REQUIRED);
    await wrapper.setProps({ catalog });
    expect(dialog(wrapper).find('.notice').exists()).toBe(false);
    expect(dialog(wrapper).get('[data-part="choice-error"]').text()).toBe(es.errors.VISIBILITY_REQUIRED);
  });

  it('keeps what was typed and says a refusal where it belongs', async () => {
    const { wrapper, submit } = make({ outcome: { ok: false, code: 'COMPONENT_GROUP_NAME_TAKEN' } });
    await openNew(wrapper);
    await type(wrapper, 'iBuilder');
    await radio(wrapper, 'ALL').setValue();
    await send(wrapper);
    expect(dialog(wrapper).get('.field [data-part="error"]').text()).toBe(es.errors.COMPONENT_GROUP_NAME_TAKEN);
    expect((dialog(wrapper).get('input.field__control').element as HTMLInputElement).value).toBe('iBuilder');
    submit.mockResolvedValueOnce({ ok: false, code: 'WIDGET_NOT_AVAILABLE' });
    await send(wrapper);
    expect(dialog(wrapper).get('[data-part="choice-error"]').text()).toBe(es.errors.WIDGET_NOT_AVAILABLE);
    submit.mockResolvedValueOnce({ ok: false, code: 'COMPONENT_GROUP_LIMIT_REACHED' });
    await send(wrapper);
    expect(dialog(wrapper).get('.notice').text()).toBe(es.errors.COMPONENT_GROUP_LIMIT_REACHED);
  });
});

describe('the dialog of a component', () => {
  it('adds one to the group it was asked from, without a visibility of its own', async () => {
    const { wrapper, submit } = make();
    await group(wrapper, 'IConstruye').get('[data-part="add-component"]').trigger('click');
    await flushPromises();
    expect(dialog(wrapper).text()).toContain('Usa el nombre que reconoce el cliente, no el del servicio técnico.');
    expect(dialog(wrapper).find('fieldset').exists()).toBe(false);
    await type(wrapper, ' Compras ');
    await send(wrapper);
    expect(submit).toHaveBeenCalledWith({ kind: 'component.add', body: { name: 'Compras', groupId: 'g2' } });
  });

  it('asks who sees one without a group, and says that one moved to a group is seen where the group is', async () => {
    const { wrapper, submit } = make();
    await pick(wrapper, component(wrapper, 'Ingreso'), 'component-menu', 'move-component');
    expect(dialog(wrapper).find('fieldset').exists()).toBe(false);
    await dialog(wrapper).get('select').setValue('');
    await send(wrapper);
    expect(submit).not.toHaveBeenCalled();
    await radio(wrapper, 'ALL').setValue();
    await send(wrapper);
    expect(submit).toHaveBeenLastCalledWith({ kind: 'component.change', id: 'c1', body: { name: 'Ingreso', description: 'La web y la app', groupId: null, visibility: { kind: 'ALL' } } });
    await pick(wrapper, component(wrapper, 'Correo'), 'component-menu', 'edit-component');
    await dialog(wrapper).get('select').setValue('g1');
    expect(dialog(wrapper).get('[data-part="audience-sentence"]').text()).toBe(copy.component.seenWithGroup);
    await send(wrapper);
    expect(submit).toHaveBeenLastCalledWith({ kind: 'component.change', id: 'c3', body: { name: 'Correo', groupId: 'g1' } });
  });

  it('changes one without a group that nobody sees without asking who sees it', async () => {
    const { wrapper, submit } = make();
    await pick(wrapper, component(wrapper, 'Correo'), 'component-menu', 'edit-component');
    await type(wrapper, 'Correos');
    await send(wrapper);
    expect(submit).toHaveBeenCalledWith({ kind: 'component.change', id: 'c3', body: { name: 'Correos', groupId: null, visibility: only() } });
  });

  it('says a refusal about who sees it when the question is not on screen', async () => {
    const { wrapper } = make({ catalog: { ...catalog, widgets: [agilice] }, outcome: { ok: false, code: 'VISIBILITY_REQUIRED' } });
    await pick(wrapper, component(wrapper, 'Ingreso'), 'component-menu', 'move-component');
    await dialog(wrapper).get('select').setValue('');
    await send(wrapper);
    expect(dialog(wrapper).get('.notice[data-part="error"]').text()).toBe(es.errors.VISIBILITY_REQUIRED);
  });

  it('says a taken name beside the name', async () => {
    const { wrapper } = make({ outcome: { ok: false, code: 'SERVICE_COMPONENT_NAME_TAKEN' } });
    await group(wrapper, 'iBuilder').get('[data-part="add-component"]').trigger('click');
    await flushPromises();
    await type(wrapper, 'Ingreso');
    await send(wrapper);
    expect(dialog(wrapper).get('.field [data-part="error"]').text()).toBe(es.errors.SERVICE_COMPONENT_NAME_TAKEN);
  });
});

describe('deleting', () => {
  it('asks first', async () => {
    const { wrapper, submit } = make();
    await pick(wrapper, component(wrapper, 'Asistencia'), 'component-menu', 'remove-component');
    expect(dialog(wrapper).text()).toContain('¿Eliminar Asistencia?');
    expect(submit).not.toHaveBeenCalled();
    await send(wrapper);
    expect(submit).toHaveBeenCalledWith({ kind: 'component.remove', id: 'c2' });
    await pick(wrapper, group(wrapper, 'IConstruye'), 'group-menu', 'remove-group');
    await send(wrapper);
    expect(submit).toHaveBeenLastCalledWith({ kind: 'group.remove', id: 'g2' });
  });

  it('says why a group with components cannot be deleted instead of offering it', async () => {
    const { wrapper } = make();
    await group(wrapper, 'iBuilder').get('[data-part="group-menu"]').trigger('click');
    expect(group(wrapper, 'iBuilder').find('[data-part="remove-group"]').exists()).toBe(false);
    expect(group(wrapper, 'iBuilder').get('[data-part="not-empty"]').text()).toBe('Mueve o elimina antes sus componentes.');
  });

  it('warns before saving that what was published will be seen where the component goes', async () => {
    const { wrapper } = make();
    await pick(wrapper, component(wrapper, 'Ingreso'), 'component-menu', 'edit-component');
    expect(dialog(wrapper).find('[data-part="widens"]').exists()).toBe(false);
    await dialog(wrapper).get('select').setValue('g2');
    expect(dialog(wrapper).get('[data-part="widens"]').text()).toBe(copy.component.widens);
    await dialog(wrapper).get('select').setValue('g1');
    expect(dialog(wrapper).find('[data-part="widens"]').exists()).toBe(false);
  });
});
