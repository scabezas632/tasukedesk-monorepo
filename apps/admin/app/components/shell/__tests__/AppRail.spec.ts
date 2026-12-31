// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { agentHueOf } from '../../../utils/agent-hue';
import AppRail from '../AppRail.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountRail = (props: Record<string, unknown>) => mount(AppRail, { props: props as never, global: { stubs: { NuxtLink } } });

const products = [{ id: 'p1', name: 'iBuilder', prefix: 'IBU' }];
const empty = { work: null, product: null, platform: null, directory: null };
const base = { products, productId: 'p1', view: 'inbox' as const, agentName: 'Ada Agent', navigation: empty };
const page = (id: string, labelKey: string, to: string) => ({ id, labelKey, to });
const section = (id: string, labelKey: string, pages: ReadonlyArray<ReturnType<typeof page>>) => ({ id, labelKey, to: pages[0]!.to, pages });

describe('the rail', () => {
  it('is the navigation landmark, with the four views of the queue as links', () => {
    const wrapper = mountRail(base);
    expect(wrapper.get('nav').attributes('aria-label')).toBe('Principal');
    const links = wrapper.findAll('nav a');
    expect(links.map((a) => a.text())).toEqual(['Bandeja', 'Asignados a mí', 'Sin asignar', 'Descartados']);
    expect(links.map((a) => a.attributes('href'))).toEqual(['/inbox', '/assigned', '/unassigned', '/discarded']);
  });

  // ADR-0191 §2: who only attends the personal data requests has no ticket to see, so the rail names none.
  it('has nothing of the tickets for who only attends the personal data requests', () => {
    const privacy = section('privacy', 'shell.platform.privacy', [page('privacy', 'shell.platform.privacy', '/platform/privacy')]);
    const wrapper = mountRail({ ...base, view: undefined, products: [], productId: '', tickets: false, navigation: { ...empty, platform: [privacy] } });
    expect(wrapper.findAll('nav a').map((a) => [a.text(), a.attributes('href')])).toEqual([['Privacidad', '/platform/privacy']]);
    expect(wrapper.findComponent({ name: 'ProductSwitcher' }).exists()).toBe(false);
    expect([wrapper.get('.rail__brand').attributes('href'), wrapper.get('.rail__brand').attributes('aria-label')]).toEqual(['/platform/privacy', 'Tasuke Desk, ir a Privacidad']);
  });

  it('marks the current view for assistive technology', () => {
    const wrapper = mountRail({ ...base, view: 'unassigned' });
    const current = wrapper.findAll('nav a[aria-current="page"]');
    expect(current.map((a) => a.text())).toEqual(['Sin asignar']);
  });

  it('shows no counts: the API has no count to show and the rail never invents one', () => {
    const wrapper = mountRail(base);
    expect(wrapper.find('[data-part="count"]').exists()).toBe(false);
  });

  it('shows no Product or Platform section when there is no screen to go to', () => {
    const text = mountRail(base).text();
    expect(text).not.toContain('Producto');
    expect(text).not.toContain('Organización');
    expect(text).not.toContain('Pronto');
  });

  it('shows the product section, one link per section to its first page, when the navigation has sections', () => {
    const wrapper = mountRail({ ...base, navigation: { ...empty, product: [section('teams', 'shell.product.teams', [page('teams', 'shell.product.teams', '/product/teams')])] } });
    const product = wrapper.get('[data-part="product-section"]');
    expect(product.text()).toContain('Producto');
    expect(product.get('a').attributes('href')).toBe('/product/teams');
    expect(product.get('a').text()).toBe('Equipos');
  });

  it('shows the platform section only when the navigation has one', () => {
    const wrapper = mountRail({ ...base, navigation: { ...empty, platform: [section('agents', 'shell.platform.agents', [page('agents', 'shell.platform.agents', '/platform/agents')])] } });
    expect(wrapper.get('[data-part="platform-section"]').text()).toContain('Personas');
  });

  it('shows the directory section, after the product and platform ones, with its link', () => {
    const wrapper = mountRail({
      ...base,
      navigation: {
        work: null,
        product: [section('teams', 'shell.product.teams', [page('teams', 'shell.product.teams', '/product/teams')])],
        platform: [section('agents', 'shell.platform.agents', [page('agents', 'shell.platform.agents', '/platform/agents')])],
        directory: [page('companies', 'shell.directory.companies', '/companies')],
      },
    });
    const sections = wrapper.findAll('section[data-part]').map((part) => part.attributes('data-part'));
    expect(sections).toEqual(['product-section', 'platform-section', 'directory-section']);
    const directory = wrapper.get('[data-part="directory-section"]');
    expect(directory.text()).toContain('Directorio');
    expect(directory.get('a').attributes('href')).toBe('/companies');
    expect(directory.get('a').text()).toBe('Empresas');
  });

  // DESIGN.md, Target layout (2026-10-29): one rail entry per section; its pages are listed on the section's own page, never in the rail.
  describe('the sections (DESIGN.md, Target layout)', () => {
    const tickets = section('tickets', 'shell.product.sections.tickets', [page('statuses', 'shell.product.statuses', '/product/statuses'), page('sla', 'shell.product.sla', '/product/sla')]);
    const integrations = section('integrations', 'shell.platform.sections.integrations', [
      page('installation-general', 'shell.platform.installationPages.general', '/platform/installation'),
      page('mailboxes', 'shell.platform.mailboxes', '/platform/mailboxes'),
      page('installation-slack', 'shell.platform.installationPages.slack', '/platform/installation/slack'),
    ]);
    const navigation = { ...empty, product: [section('teams', 'shell.product.teams', [page('teams', 'shell.product.teams', '/product/teams')]), tickets], platform: [integrations] };

    it('lists one link per section, named by the section, leading to its first page, with no disclosure', () => {
      const wrapper = mountRail({ ...base, navigation });
      expect(wrapper.findAll('[data-part="product-section"] a').map((a) => [a.text(), a.attributes('href')])).toEqual([['Equipos', '/product/teams'], ['Tickets', '/product/statuses']]);
      expect(wrapper.findAll('[data-part="platform-section"] a').map((a) => [a.text(), a.attributes('href')])).toEqual([['Integraciones', '/platform/installation']]);
      expect(wrapper.find('nav button').exists()).toBe(false);
      expect(wrapper.text()).not.toContain('Estados');
    });

    it.each([
      ['/product/sla', 'Tickets'],
      ['/product/statuses/', 'Tickets'],
      ['/platform/mailboxes', 'Integraciones'],
      ['/platform/installation/slack', 'Integraciones'],
      ['/platform/installation?tab=1', 'Integraciones'],
    ])('marks the section of %s as the current one', (currentPath, current) => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath, navigation });
      expect(wrapper.findAll('nav a[aria-current="page"]').map((a) => a.text())).toEqual([current]);
    });

    it('marks nothing outside the sections', () => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath: '/contacts', navigation });
      expect(wrapper.findAll('nav a[aria-current="page"]')).toHaveLength(0);
    });
  });

  it('lists the work entries («Búsqueda de tickets») with the views of the queue, and marks them on their page', () => {
    const wrapper = mountRail({ ...base, view: undefined, currentPath: '/platform/search', navigation: { ...empty, work: [page('search', 'shell.work.search', '/platform/search')] } });
    const link = wrapper.get('[data-part="work-search"]');
    expect(link.attributes('href')).toBe('/platform/search');
    expect(link.text()).toBe('Búsqueda de tickets');
    expect(link.attributes('aria-current')).toBe('page');
    expect(wrapper.find('[data-part="platform-section"]').exists()).toBe(false);
  });

  it('is visibly a switcher when there is more than one product', () => {
    const wrapper = mountRail({ ...base, products: [...products, { id: 'p2', name: 'Alfa', prefix: 'ALF' }] });
    expect(wrapper.get('[data-part="trigger"]').text()).toBe('iBuilder');
    expect(wrapper.find('[data-part="trigger"] svg').exists()).toBe(true);
  });

  it('says who is signed in and lets them sign out', async () => {
    const wrapper = mountRail(base);
    expect(wrapper.get('[data-testid="agent-name"]').text()).toBe('Ada Agent');
    await wrapper.get('[data-part="logout"]').trigger('click');
    expect(wrapper.emitted('logout')).toHaveLength(1);
  });

  it('opens the profile from the agent’s name, with their mark beside it (ADR-0102 §1.1)', () => {
    const wrapper = mountRail({ ...base, agentAvatar: '/api/agents/a/avatar?size=64&v=1' });
    const link = wrapper.get('[data-part="profile-link"]');
    expect(link.attributes('href')).toBe('/profile');
    expect(link.attributes('aria-current')).toBeUndefined();
    expect(link.get('[data-testid="agent-name"]').text()).toBe('Ada Agent');
    expect(link.get('[data-part="agent-mark"] img').attributes('alt')).toBe('');
    expect(mountRail({ ...base, currentPath: '/profile' }).get('[data-part="profile-link"]').attributes('aria-current')).toBe('page');
    expect(mountRail(base).get('[data-part="agent-mark"]').attributes('data-initials')).toBe('AA');
  });

  it('wears the agent’s own tone on their mark once it knows their id, and the neutral one until then (ADR-0102 §2.6)', () => {
    const id = '019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e73';
    expect(mountRail({ ...base, agentId: id }).get('[data-part="agent-mark"]').attributes('data-hue')).toBe(agentHueOf(id));
    expect(mountRail(base).get('[data-part="agent-mark"]').attributes('data-hue')).toBeUndefined();
  });

  // ADR-0102 §1.1 (amended 2026-11-13): the language and the theme are set only in the agent's preferences, at /profile.
  it('offers neither the language nor the theme: both are in the agent’s preferences', () => {
    const foot = mountRail(base).get('.rail__foot');
    expect(foot.find('[data-part="theme"]').exists()).toBe(false);
    expect(foot.find('select').exists()).toBe(false);
  });

  it('shows the installed version, quiet at the foot, as the link to «Cambios recientes»', () => {
    const version = mountRail({ ...base, version: '0.9.0' }).get('.rail__foot [data-part="version"]');
    expect(version.element.tagName).toBe('A');
    expect(version.text()).toBe('Versión 0.9.0');
    expect(version.attributes('href')).toBe('/changelog');
    expect(version.attributes('aria-label')).toBe('Versión 0.9.0: ver los cambios recientes');
    expect(version.attributes('aria-current')).toBeUndefined();
  });

  it('says «Nuevo» at the version while there is a release the agent has not seen, also to assistive technology', () => {
    const version = mountRail({ ...base, version: '0.9.0', versionNews: true }).get('[data-part="version"]');
    expect(version.get('[data-part="version-new"]').text()).toBe('Nuevo');
    expect(version.attributes('aria-label')).toBe('Versión 0.9.0, Nuevo: ver los cambios recientes');
    expect(mountRail({ ...base, version: '0.9.0' }).find('[data-part="version-new"]').exists()).toBe(false);
  });

  it('marks the version as the page you are on while «Cambios recientes» is open', () => {
    const version = mountRail({ ...base, version: '0.9.0', currentPath: '/changelog' }).get('[data-part="version"]');
    expect(version.attributes('aria-current')).toBe('page');
  });

  it('shows no version when it is given none', () => {
    expect(mountRail(base).find('[data-part="version"]').exists()).toBe(false);
  });

  it('passes the product chosen on', async () => {
    const wrapper = mountRail({ ...base, products: [...products, { id: 'p2', name: 'Alfa', prefix: 'ALF' }] });
    await wrapper.get('[data-part="trigger"]').trigger('click');
    await wrapper.findAll('[role="option"]')[1]!.trigger('click');
    expect(wrapper.emitted('select-product')).toEqual([['p2']]);
  });
});

// ADR-0170 §8: the same rail, with the menu of the application that is open.
describe('the rail in Dojo', () => {
  const dojo = { ...base, view: undefined, products: [{ id: 'p1', name: 'Mesa de ayuda' }], application: 'dojo', applications: ['desk', 'dojo'], currentPath: '/dojo' };

  it('shows the menu of Dojo and nothing of the tickets: no queue, no triage or escalations', () => {
    const wrapper = mountRail({ ...dojo, triage: { member: true, pending: 3 }, escalations: true, myEscalations: true });
    const nav = wrapper.get('nav[aria-label="Principal"]');
    expect(nav.findAll('a').map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')])).toEqual([['Artículos', '/dojo', 'page']]);
    expect(nav.find('h2').exists()).toBe(false);
  });

  // ADR-0170 §8: the configuration both applications use, under the same headings as in Desk.
  it('has under its own pages the sections it shares with Desk, by product and organization, and marks the one that is open', () => {
    const navigation = {
      ...empty,
      product: [section('topics', 'shell.product.topics', [page('topics', 'shell.product.topics', '/product/topics')])],
      platform: [section('products', 'shell.platform.products', [page('products', 'shell.platform.products', '/platform/products'), page('productGroups', 'shell.platform.productGroups', '/platform/product-groups')])],
    };
    const nav = mountRail({ ...dojo, navigation, currentPath: '/platform/product-groups/g1' }).get('nav[aria-label="Principal"]');
    expect(nav.findAll('h2').map((heading) => heading.text())).toEqual(['Producto', 'Organización']);
    expect(nav.findAll('a').map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')])).toEqual([
      ['Artículos', '/dojo', undefined],
      ['Temas', '/product/topics', undefined],
      ['Productos', '/platform/products', 'page'],
    ]);
  });

  it('has the settings of the product for who administers it, and only the page that is open is current', () => {
    const links = (props: object) => mountRail({ ...dojo, ...props }).get('nav[aria-label="Principal"]').findAll('a').map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')]);
    expect(links({ dojoAccess: 'ADMIN', currentPath: '/dojo/settings' })).toEqual([['Artículos', '/dojo', undefined], ['Cursos', '/dojo/courses', undefined], ['Rutas', '/dojo/paths', undefined], ['Indicadores', '/dojo/indicators', undefined], ['Configuración', '/dojo/settings', 'page']]);
    expect(links({ dojoAccess: 'EDITOR' })).toEqual([['Artículos', '/dojo', 'page'], ['Cursos', '/dojo/courses', undefined], ['Rutas', '/dojo/paths', undefined], ['Indicadores', '/dojo/indicators', undefined]]);
    expect(links({ dojoAccess: 'AUTHOR' })).toEqual([['Artículos', '/dojo', 'page']]);
  });

  it('names the product, which has no prefix here', () => {
    expect(mountRail(dojo).get('[data-part="switcher-name"]').text()).toBe('Mesa de ayuda');
  });

  it('makes the brand the switcher of who has both applications, saying the product they stay in', async () => {
    const wrapper = mountRail({ ...dojo, keptProduct: 'Mesa de ayuda' });
    expect(wrapper.find('.rail__brand').exists()).toBe(false);
    await wrapper.get('[data-part="application-switcher"]').trigger('click');
    expect(wrapper.get('nav[aria-label="Aplicaciones"]').text()).toContain('Desk');
    expect(wrapper.text()).toContain('Al cambiar sigues en Mesa de ayuda.');
    expect(mountRail({ ...base, applications: ['desk', 'dojo'] }).get('[data-part="application-switcher"]').text()).toContain('Desk');
  });

  it.each([
    ['desk', base, '/inbox', 'Tasuke Desk, ir a la bandeja'],
    ['dojo', { ...dojo, applications: ['dojo'] }, '/dojo', 'Tasuke Dojo, ir a los artículos'],
  ])('keeps the brand a link home for who only has %s', (_, props, home, name) => {
    const wrapper = mountRail(props);
    expect(wrapper.find('[data-part="application-switcher"]').exists()).toBe(false);
    expect([wrapper.get('.rail__brand').attributes('href'), wrapper.get('.rail__brand').attributes('aria-label')]).toEqual([home, name]);
  });
});

// ADR-0173 §1: Shirase has its own menu and no product.
describe('the rail in Shirase', () => {
  const shirase = { ...base, view: undefined, application: 'shirase', applications: ['shirase'], currentPath: '/shirase/components' };

  it('shows its own menu, nothing of the tickets, and nothing in the place of the product', () => {
    const wrapper = mountRail({ ...shirase, triage: { member: true, pending: 3 }, escalations: true, myEscalations: true });
    const nav = wrapper.get('nav[aria-label="Principal"]');
    expect(nav.findAll('a').map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')])).toEqual([['Comunicados', '/shirase/bulletins', undefined], ['Componentes', '/shirase/components', 'page'], ['Página de estado', '/shirase/status-page', undefined]]);
    expect(wrapper.find('[data-part="switcher-name"]').exists()).toBe(false);
  });

  it('adds «Monitoreo» for who publishes, and marks it on the page of a connection', () => {
    const links = mountRail({ ...shirase, publishes: true, currentPath: '/shirase/monitoring/c1' }).get('nav[aria-label="Principal"]').findAll('a');
    expect(links.map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')])).toEqual([['Comunicados', '/shirase/bulletins', undefined], ['Componentes', '/shirase/components', undefined], ['Monitoreo', '/shirase/monitoring', 'page'], ['Página de estado', '/shirase/status-page', undefined]]);
  });

  it('has under its own pages the sections of the organization that it shares with Desk, and marks the one that is open', () => {
    const look = [page('organizationBrand', 'shell.platform.organizationBrand', '/platform/brand'), page('organizationPublicPages', 'shell.platform.organizationPublicPages', '/platform/public-pages')];
    const navigation = { ...empty, platform: [section('organizationBrand', 'shell.platform.organizationBrand', look), section('agents', 'shell.platform.agents', [page('agents', 'shell.platform.agents', '/platform/agents')])] };
    const nav = mountRail({ ...shirase, navigation, currentPath: '/platform/public-pages' }).get('nav[aria-label="Principal"]');
    expect(nav.findAll('h2').map((heading) => heading.text())).toEqual(['Organización']);
    expect(nav.findAll('a').map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')])).toEqual([
      ['Comunicados', '/shirase/bulletins', undefined],
      ['Componentes', '/shirase/components', undefined],
      ['Página de estado', '/shirase/status-page', undefined],
      ['Marca', '/platform/brand', 'page'],
      ['Personas', '/platform/agents', undefined],
    ]);
  });

  it('marks nothing on a page shared with the other applications, and keeps the foot', () => {
    const wrapper = mountRail({ ...shirase, currentPath: '/profile' });
    expect(wrapper.get('nav[aria-label="Principal"] a').attributes('aria-current')).toBeUndefined();
    expect(wrapper.text()).toContain('Ada Agent');
  });

  it('keeps the brand a link home for who only has it, and the switcher for who has more', () => {
    const brand = mountRail(shirase).get('.rail__brand');
    expect([brand.attributes('href'), brand.attributes('aria-label')]).toEqual(['/shirase/bulletins', 'Tasuke Shirase, ir a los comunicados']);
    expect(mountRail({ ...shirase, applications: ['desk', 'shirase'] }).get('[data-part="application-switcher"]').text()).toContain('Shirase');
  });
});
