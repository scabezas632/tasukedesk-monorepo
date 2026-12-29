// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { computed, defineComponent, h, nextTick } from 'vue';
import ConfigPage from '../ConfigPage.vue';
import ConfigPageAction from '../ConfigPageAction.vue';
import { PANEL_APPLICATION } from '../../../utils/applications';
import { SECTION_ROW_SHOWN } from '../../../utils/navigation';

const make = (props: Record<string, unknown> = {}) =>
  mount(ConfigPage, {
    props: { title: 'Equipos', description: 'Quién atiende', productName: 'iBuilder', state: 'ready', ...props },
    slots: { default: '<p data-part="content">contenido</p>' },
  });

describe('the frame of a configuration screen', () => {
  it('leaves the whole screen to one that brings its own frame, once it is ready', () => {
    const ready = make({ framed: true });
    expect(ready.find('h1').exists()).toBe(false);
    expect(ready.get('[data-part="content"]').text()).toBe('contenido');
    const loading = make({ framed: true, state: 'loading' });
    expect(loading.get('h1').text()).toBe('Equipos');
    expect(loading.find('[data-part="content"]').exists()).toBe(false);
  });

  it('shows the title, the product it is about, the description, and the content when ready', () => {
    const wrapper = make();
    expect(wrapper.get('h1').text()).toBe('Equipos');
    expect(wrapper.text()).toContain('iBuilder');
    expect(wrapper.text()).toContain('Quién atiende');
    expect(wrapper.find('[data-part="content"]').exists()).toBe(true);
  });

  it('has a search beside the title only where a screen gives one', () => {
    expect(make().find('[data-part="search"]').exists()).toBe(false);
    const wrapper = mount(ConfigPage, { props: { title: 'Artículos', productName: '', state: 'ready' }, slots: { search: '<input type="search">' } });
    expect(wrapper.find('header [data-part="search"] input').exists()).toBe(true);
  });

  // Beside a search or a short button the words would squeeze the title: a screen may give them the whole width, and they are still said once and right after it.
  it('gives the description a row of its own where a screen asks for it', () => {
    expect(make().get('.cfg__title').find('[data-part="description"]').exists()).toBe(true);
    for (const state of ['ready', 'loading', 'error', 'forbidden'] as const) {
      const wrapper = make({ descriptionRow: true, state });
      expect(wrapper.findAll('[data-part="description"]')).toHaveLength(1);
      expect(wrapper.get('.cfg__title').element.nextElementSibling).toBe(wrapper.get('header > [data-part="description"]').element);
    }
    expect(make({ descriptionRow: true, description: undefined }).find('[data-part="description"]').exists()).toBe(false);
  });

  // The breadcrumb is part of the frame, above the title, in every state: a screen that failed to load still says where it is and the way up.
  it('shows the way up inside the frame, above the title, in every state, when the screen has one', () => {
    const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
    for (const state of ['ready', 'loading', 'error', 'forbidden'] as const) {
      const wrapper = mount(ConfigPage, {
        props: { title: 'Acme', productName: 'iBuilder', state, breadcrumb: { label: 'Empresas', to: '/companies' } },
        slots: { default: '<p />' },
        global: { stubs: { NuxtLink } },
      });
      const nav = wrapper.get('section.cfg nav');
      expect(nav.attributes('aria-label')).toBe(es.config.breadcrumb);
      expect(nav.get('[data-part="back"]').attributes('href')).toBe('/companies');
      expect(nav.text()).toBe('Empresas');
      expect(wrapper.get('section.cfg').element.firstElementChild).toBe(nav.element); // above the title
    }
  });

  it('shows no breadcrumb when the screen has no way up', () => {
    expect(make().find('nav').exists()).toBe(false);
  });

  it('shows only a loading state while it loads: no content', () => {
    const wrapper = make({ state: 'loading' });
    expect(wrapper.text()).toContain(es.config.loading);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });

  it('tells who can configure when the agent is not the administrator, and shows no content', () => {
    const wrapper = make({ state: 'forbidden' });
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    expect(wrapper.text()).toContain('iBuilder');
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });

  it('says a platform screen is for platform administrators, with no product named', () => {
    const wrapper = make({ state: 'forbidden', productName: '', audience: 'platform' });
    expect(wrapper.text()).toContain(es.config.forbiddenPlatform.title);
    expect(wrapper.text()).not.toContain(es.config.forbidden.title);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });

  it('says a screen for every member needs a role in some product, with no product named', () => {
    const wrapper = make({ state: 'forbidden', productName: '', audience: 'member' });
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    expect(wrapper.text()).not.toContain(es.config.forbiddenPlatform.title);
  });

  it('says the error of the API in words and offers to try again', async () => {
    const wrapper = make({ state: 'error', code: 'API_UNREACHABLE' });
    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('says there is no product in use', () => {
    const wrapper = make({ state: 'noProduct', productName: '' });
    expect(wrapper.text()).toContain(es.config.noProduct.title);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });

  it('says what the screen is for in every state, not only when it is ready', () => {
    for (const state of ['ready', 'loading', 'error', 'forbidden', 'noProduct'] as const) {
      expect(make({ state }).get('[data-part="description"]').text()).toBe('Quién atiende');
    }
  });

  it('says where the screen is above the title: its section of the rail and the product', () => {
    const wrapper = make({ section: 'tickets' });
    const context = wrapper.get('[data-part="context"]');
    expect(context.text().replace(/\s+/g, ' ')).toBe(`${es.shell.product.sections.tickets} · iBuilder`);
    const head = wrapper.get('header.cfg__head').element;
    expect(context.element.compareDocumentPosition(wrapper.get('h1').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(head.contains(context.element)).toBe(true);
    expect(make({ productName: '', audience: 'platform', state: 'forbidden' }).get('[data-part="context"]').text()).toBe(es.shell.platform.title);
  });

  it('names the product alone for a page that is a section of its own, and the organization and its section for a page of the organization', () => {
    expect(make().get('[data-part="context"]').text()).toBe('iBuilder');
    expect(make({ productName: '', audience: 'platform', section: 'access' }).get('[data-part="context"]').text().replace(/\s+/g, ' ')).toBe(`${es.shell.platform.title} · ${es.shell.platform.sections.access}`);
  });

  // ADR-0170 §8: «Temas» is under «Tickets» in the menu of Desk and a section of its own in the one of Dojo, where nothing is called that.
  it('names no section of Desk in Dojo nor in Shirase: only the product, or the organization', () => {
    const context = (application: 'desk' | 'dojo' | 'shirase', props: Record<string, unknown>) =>
      mount(ConfigPage, { props: { title: 'Temas', productName: 'iBuilder', state: 'ready', ...props }, global: { provide: { [PANEL_APPLICATION as symbol]: computed(() => application) } } })
        .get('[data-part="context"]').text().replace(/\s+/g, ' ');
    expect(context('dojo', { section: 'tickets' })).toBe('iBuilder');
    for (const application of ['dojo', 'shirase'] as const) expect(context(application, { section: 'organizationBrand', productName: '', audience: 'platform' })).toBe(es.shell.platform.title);
    expect(context('desk', { section: 'tickets' })).toBe(`${es.shell.product.sections.tickets} · iBuilder`);
  });

  // DESIGN.md, Sections and sub-navigation: the section's row names the section and the product, so the line above the title would say them twice.
  it('drops the context line under the row of a section, and the row closes the gap above the title', () => {
    const under = (shown: boolean) => mount(ConfigPage, {
      props: { title: 'Estados', productName: 'iBuilder', state: 'ready', section: 'tickets' },
      global: { provide: { [SECTION_ROW_SHOWN as symbol]: computed(() => shown) } },
    });
    expect(under(true).find('[data-part="context"]').exists()).toBe(false);
    expect(under(true).get('section.cfg').classes()).toContain('cfg--under-row');
    expect(under(false).find('[data-part="context"]').exists()).toBe(true);
    expect(under(false).get('section.cfg').classes()).not.toContain('cfg--under-row');
  });

  it('keeps what chooses the content under the header in every state', () => {
    for (const state of ['ready', 'loading', 'error', 'forbidden'] as const) {
      const wrapper = mount(ConfigPage, { props: { title: 'Respuestas rápidas', productName: 'iBuilder', state }, slots: { controls: '<div data-part="filter">filtro</div>' } });
      expect(wrapper.find('[data-part="controls"] [data-part="filter"]').exists()).toBe(true);
    }
    expect(make().find('[data-part="controls"]').exists()).toBe(false);
  });

  // DESIGN.md, Target layout: the screen's main action lives in the header, as its one action button; the panel that owns it puts it there.
  it('puts the main action of the panel in its header', async () => {
    const Panel = defineComponent({ setup: () => () => h('div', { 'data-part': 'panel' }, [h(ConfigPageAction, null, { default: () => h('button', { 'data-part': 'main' }, 'Añadir') })]) });
    const wrapper = mount(ConfigPage, { props: { title: 'Equipos', productName: 'iBuilder', state: 'ready' }, slots: { default: () => h(Panel) }, attachTo: document.body });
    await nextTick();
    const actions = wrapper.get('header.cfg__head [data-part="actions"]');
    expect(actions.find('[data-part="main"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="panel"]').find('[data-part="main"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('leaves the action where the panel put it when there is no frame to hold it', () => {
    const wrapper = mount(ConfigPageAction, { slots: { default: '<button data-part="main">Añadir</button>' } });
    expect(wrapper.find('[data-part="main"]').exists()).toBe(true);
  });
});
