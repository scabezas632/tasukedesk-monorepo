// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Company } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import CompaniesPanel from '../CompaniesPanel.vue';

const companies: Company[] = [
  { id: 'c2', name: 'Globex', domains: [] },
  { id: 'c1', name: 'Acme', domains: ['acme.test', 'acme.example'] },
];
const ok: ConfigOutcome = { ok: true };
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };

function make(options: { list?: Company[]; canManage?: boolean; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const wrapper = mount(CompaniesPanel, { props: { companies: options.list ?? companies, canManage: options.canManage ?? true, submit }, attachTo: document.body, global: { stubs: { NuxtLink } } });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;

describe('the registry of companies', () => {
  it('lists the companies by name with every domain, and says when one has none', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Acme', 'Globex']);
    expect(row(wrapper, 'Acme').findAll('[data-part="domain"]').map((d) => d.text())).toEqual(['acme.test', 'acme.example']);
    expect(row(wrapper, 'Globex').get('[data-part="no-domains"]').text()).toBe(es.config.companies.noDomains);
    wrapper.unmount();
  });

  // ADR-0032 (updated): the history of a company is its own page, for who may read the registry and for who keeps it.
  it('links each company by name to its page, whoever the agent is', () => {
    for (const canManage of [true, false]) {
      const { wrapper } = make({ canManage });
      expect(row(wrapper, 'Acme').get('[data-part="name"]').attributes('href')).toBe('/companies/c1');
      expect(row(wrapper, 'Globex').get('[data-part="name"]').attributes('href')).toBe('/companies/c2');
      wrapper.unmount();
    }
  });

  it('labels every cell for the phone layout', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Acme').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Empresa', 'Dominios']);
    wrapper.unmount();
  });

  it('teaches how it starts when the registry is empty, and offers creating to who can', () => {
    const { wrapper } = make({ list: [] });
    expect(wrapper.text()).toContain(es.config.companies.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.find('[data-part="new-company"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('finds companies by name or by domain, and says when none matches', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="search"] input').setValue('example');
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Acme']);
    await wrapper.get('[data-part="search"] input').setValue('zzz');
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.config.companies.noMatch.title);
    wrapper.unmount();
  });

  it('only reads for who may not keep the registry: no creating, no adding a domain', () => {
    const { wrapper } = make({ canManage: false });
    expect(wrapper.find('[data-part="new-company"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="add-domain"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="rename"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="remove-domain"]').exists()).toBe(false);
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Acme', 'Globex']);
    wrapper.unmount();
  });

  // Renaming and the domains moved to the page of each company; the list keeps creating.
  it('offers no renaming and no domain editing on the list, even to who keeps the registry', () => {
    const { wrapper } = make();
    expect(wrapper.find('[data-part="new-company"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="rename"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="add-domain"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="remove-domain"]').exists()).toBe(false);
    expect(wrapper.findAll('thead th')).toHaveLength(2);
    wrapper.unmount();
  });

  it('says in words that reading is all there is, for who may only read', () => {
    const { wrapper } = make({ canManage: false });
    expect(wrapper.get('[data-part="read-only"]').text()).toBe(es.config.companies.readOnly);
    wrapper.unmount();
    const { wrapper: admin } = make();
    expect(admin.find('[data-part="read-only"]').exists()).toBe(false);
    admin.unmount();
  });
});

describe('creating a company', () => {
  const open = async (wrapper: W) => {
    await wrapper.get('[data-part="new-company"]').trigger('click');
    return dialogOf(wrapper, es.config.companies.createTitle);
  };

  it('sends the name trimmed and closes', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('  Initech ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'company.create', name: 'Initech' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('refuses a blank name and a name over 200 characters before asking, and says why', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('  ');
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.empty);
    await dialog.get('input').setValue('x'.repeat(201));
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.companies.nameTooLong);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('stays open with what was typed and says why when the API refuses', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'COMPANY_NAME_TAKEN' })) });
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('Acme');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.COMPANY_NAME_TAKEN);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Acme');
    wrapper.unmount();
  });
});
