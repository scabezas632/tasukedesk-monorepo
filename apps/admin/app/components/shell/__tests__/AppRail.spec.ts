// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import AppRail from '../AppRail.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountRail = (props: Record<string, unknown>) => mount(AppRail, { props: props as never, global: { stubs: { NuxtLink } } });

const products = [{ id: 'p1', name: 'iBuilder', prefix: 'IBU' }];
const base = { products, productId: 'p1', view: 'inbox' as const, agentName: 'Ada Agent', navigation: { product: null, platform: null, directory: null } };
const item = (id: string, labelKey: string, to: string) => ({ id, labelKey, to });

describe('the rail', () => {
  it('is the navigation landmark, with the four views of the queue as links', () => {
    const wrapper = mountRail(base);
    expect(wrapper.get('nav').attributes('aria-label')).toBe('Principal');
    const links = wrapper.findAll('nav a');
    expect(links.map((a) => a.text())).toEqual(['Bandeja', 'Asignados a mí', 'Sin asignar', 'Descartados']);
    expect(links.map((a) => a.attributes('href'))).toEqual(['/inbox', '/assigned', '/unassigned', '/discarded']);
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

  it('shows the product section, with links, when the navigation has entries', () => {
    const wrapper = mountRail({ ...base, navigation: { product: [item('teams', 'shell.product.teams', '/product/teams')], platform: null, directory: null } });
    const section = wrapper.get('[data-part="product-section"]');
    expect(section.text()).toContain('Producto');
    expect(section.get('a').attributes('href')).toBe('/product/teams');
    expect(section.get('a').text()).toBe('Equipos');
  });

  it('shows the platform section only when the navigation has one', () => {
    const wrapper = mountRail({ ...base, navigation: { product: null, platform: [item('agents', 'shell.platform.agents', '/platform/agents')], directory: null } });
    expect(wrapper.get('[data-part="platform-section"]').text()).toContain('Agentes');
  });

  it('shows the directory section, after the product and platform ones, with its link', () => {
    const wrapper = mountRail({
      ...base,
      navigation: { product: [item('teams', 'shell.product.teams', '/product/teams')], platform: [item('agents', 'shell.platform.agents', '/platform/agents')], directory: [item('companies', 'shell.directory.companies', '/companies')] },
    });
    const sections = wrapper.findAll('section[data-part]').map((section) => section.attributes('data-part'));
    expect(sections).toEqual(['product-section', 'platform-section', 'directory-section']);
    const directory = wrapper.get('[data-part="directory-section"]');
    expect(directory.text()).toContain('Directorio');
    expect(directory.get('a').attributes('href')).toBe('/companies');
    expect(directory.get('a').text()).toBe('Empresas');
  });

  describe('the product configuration in groups (DESIGN.md, Target layout)', () => {
    const admin = {
      product: [
        item('teams', 'shell.product.teams', '/product/teams'),
        item('statuses', 'shell.product.statuses', '/product/statuses'),
        item('sla', 'shell.product.sla', '/product/sla'),
        item('replies', 'shell.product.replies', '/product/replies'),
      ],
      platform: null,
      directory: null,
    };
    const toggle = (wrapper: ReturnType<typeof mountRail>, id: string) => wrapper.get(`[data-part="group-${id}"] button`);
    const list = (wrapper: ReturnType<typeof mountRail>, id: string) => wrapper.get(`[data-part="group-${id}"] ul`);

    it('names each group by its words and its count of entries, closed until pressed', () => {
      const wrapper = mountRail({ ...base, navigation: admin });
      const groups = wrapper.findAll('[data-part="product-section"] > [data-part^="group-"]').map((group) => group.attributes('data-part'));
      expect(groups).toEqual(['group-people', 'group-tickets', 'group-channels']);
      expect(toggle(wrapper, 'tickets').text()).toContain('Tickets');
      expect(toggle(wrapper, 'tickets').get('[data-part="group-count"]').text()).toBe('2');
      expect(toggle(wrapper, 'tickets').attributes('aria-expanded')).toBe('false');
      expect(list(wrapper, 'tickets').attributes('hidden')).toBeDefined();
      expect(toggle(wrapper, 'tickets').attributes('aria-controls')).toBe(list(wrapper, 'tickets').attributes('id'));
    });

    it('opens a group on press and closes it on the next one', async () => {
      const wrapper = mountRail({ ...base, navigation: admin });
      await toggle(wrapper, 'channels').trigger('click');
      expect(toggle(wrapper, 'channels').attributes('aria-expanded')).toBe('true');
      expect(list(wrapper, 'channels').attributes('hidden')).toBeUndefined();
      expect(list(wrapper, 'channels').get('a').text()).toBe('Envío de respuestas');
      await toggle(wrapper, 'channels').trigger('click');
      expect(toggle(wrapper, 'channels').attributes('aria-expanded')).toBe('false');
    });

    it('keeps open the group that holds the current page, and marks the page', async () => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath: '/product/statuses', navigation: admin });
      expect(toggle(wrapper, 'tickets').attributes('aria-expanded')).toBe('true');
      await toggle(wrapper, 'tickets').trigger('click');
      expect(toggle(wrapper, 'tickets').attributes('aria-expanded')).toBe('true');
      expect(list(wrapper, 'tickets').get('a[aria-current="page"]').text()).toBe('Estados');
      expect(toggle(wrapper, 'people').attributes('aria-expanded')).toBe('false');
    });

    it('opens the only group when there is no other to tell it from (a member who reads the SLA)', () => {
      const wrapper = mountRail({ ...base, navigation: { product: [item('sla', 'shell.product.sla', '/product/sla')], platform: null, directory: null } });
      expect(toggle(wrapper, 'tickets').attributes('aria-expanded')).toBe('true');
    });
  });

  describe('an organization entry with pages under it («Instalación»: General, Slack, Gmail)', () => {
    const installation = {
      ...item('installation', 'shell.platform.installation', '/platform/installation'),
      children: [
        item('installation-general', 'shell.platform.installationPages.general', '/platform/installation'),
        item('installation-slack', 'shell.platform.installationPages.slack', '/platform/installation/slack'),
        item('installation-gmail', 'shell.platform.installationPages.gmail', '/platform/installation/gmail'),
      ],
    };
    const platform = { product: null, platform: [item('agents', 'shell.platform.agents', '/platform/agents'), installation], directory: null };
    const toggle = (wrapper: ReturnType<typeof mountRail>) => wrapper.get('[data-part="entry-installation"] button');
    const list = (wrapper: ReturnType<typeof mountRail>) => wrapper.get('[data-part="entry-installation"] ul');

    it('is a disclosure named by the entry, closed until pressed, that holds a link to each page', async () => {
      const wrapper = mountRail({ ...base, navigation: platform });
      expect(toggle(wrapper).text()).toContain('Instalación');
      expect(toggle(wrapper).attributes('aria-expanded')).toBe('false');
      expect(toggle(wrapper).attributes('aria-controls')).toBe(list(wrapper).attributes('id'));
      expect(list(wrapper).attributes('hidden')).toBeDefined();
      await toggle(wrapper).trigger('click');
      expect(toggle(wrapper).attributes('aria-expanded')).toBe('true');
      expect(list(wrapper).findAll('a').map((a) => [a.text(), a.attributes('href')])).toEqual([
        ['General', '/platform/installation'],
        ['Slack', '/platform/installation/slack'],
        ['Gmail', '/platform/installation/gmail'],
      ]);
      expect(wrapper.get('[data-part="platform-section"] > ul > li > a').text()).toBe('Agentes'); // an entry without pages stays a plain link
    });

    it('stays open on a page under it and marks that page only, not the general one above it', async () => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath: '/platform/installation/slack', navigation: platform });
      expect(toggle(wrapper).attributes('aria-expanded')).toBe('true');
      expect(toggle(wrapper).attributes('data-current')).toBe('true');
      await toggle(wrapper).trigger('click');
      expect(toggle(wrapper).attributes('aria-expanded')).toBe('true');
      expect(list(wrapper).findAll('a[aria-current="page"]').map((a) => a.text())).toEqual(['Slack']);
    });

    it('marks the general page on the address of the entry itself', () => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath: '/platform/installation', navigation: platform });
      expect(list(wrapper).findAll('a[aria-current="page"]').map((a) => a.text())).toEqual(['General']);
    });

    // General is the entry's own address, so only that page is it: with a trailing slash, a query or a fragment it still is, and Slack and Gmail below it never are.
    it.each(['/platform/installation/', '/platform/installation?tab=1', '/platform/installation/#top'])('marks only the general page on %s, its own address written another way', (currentPath) => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath, navigation: platform });
      expect(list(wrapper).findAll('a[aria-current="page"]').map((a) => a.text())).toEqual(['General']);
      expect(toggle(wrapper).attributes('aria-expanded')).toBe('true');
    });

    it.each(['/platform/installation/slack/', '/platform/installation/gmail?step=2'])('marks the page below the general one on %s, never General', (currentPath) => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath, navigation: platform });
      expect(list(wrapper).findAll('a[aria-current="page"]').map((a) => a.text())).toEqual([currentPath.includes('slack') ? 'Slack' : 'Gmail']);
    });

    it('marks a plain entry of the organization when it is the current page', () => {
      const wrapper = mountRail({ ...base, view: undefined, currentPath: '/platform/agents', navigation: platform });
      expect(wrapper.findAll('[data-part="platform-section"] a[aria-current="page"]').map((a) => a.text())).toEqual(['Agentes']);
      expect(toggle(wrapper).attributes('aria-expanded')).toBe('false');
    });
  });

  it('is visibly a switcher when there is more than one product', () => {
    const wrapper = mountRail({ ...base, products: [...products, { id: 'p2', name: 'Alfa', prefix: 'ALF' }] });
    expect(wrapper.get('[data-part="trigger"]').text()).toContain('Cambiar');
    expect(wrapper.find('[data-part="trigger"] svg').exists()).toBe(true);
  });

  it('says who is signed in and lets them sign out or change language', async () => {
    const wrapper = mountRail(base);
    expect(wrapper.get('[data-testid="agent-name"]').text()).toBe('Ada Agent');
    await wrapper.get('[data-part="logout"]').trigger('click');
    expect(wrapper.emitted('logout')).toHaveLength(1);
    await wrapper.get('select').setValue('en');
    expect(wrapper.emitted('locale')).toEqual([['en']]);
  });

  it('passes the product chosen on', async () => {
    const wrapper = mountRail({ ...base, products: [...products, { id: 'p2', name: 'Alfa', prefix: 'ALF' }] });
    await wrapper.get('[data-part="trigger"]').trigger('click');
    await wrapper.findAll('[role="option"]')[1]!.trigger('click');
    expect(wrapper.emitted('select-product')).toEqual([['p2']]);
  });
});
