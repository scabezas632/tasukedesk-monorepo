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
    expect(row(wrapper, 'Acme').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Empresa', 'Dominios', 'Acciones']);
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

describe('adding a domain', () => {
  const open = async (wrapper: W, name = 'Acme') => {
    await row(wrapper, name).get('[data-part="add-domain"]').trigger('click');
    return dialogOf(wrapper, es.config.companies.domainTitle.replace('{company}', name));
  };

  it('names the company, sends the domain trimmed and closes', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper, 'Globex');
    await dialog.get('input').setValue(' globex.test ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'company.addDomain', companyId: 'c2', domain: 'globex.test' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('refuses a blank domain before asking', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.companies.domainEmpty);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each(['COMPANY_DOMAIN_TAKEN', 'FREE_EMAIL_DOMAIN_NOT_ALLOWED', 'INVALID_COMPANY_DATA'])('stays open and says %s in words', async (code) => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code })) });
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('gmail.com');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe((es.errors as Record<string, string>)[code]);
    wrapper.unmount();
  });

  it('starts empty each time it is opened', async () => {
    const { wrapper } = make();
    let dialog = await open(wrapper);
    await dialog.get('input').setValue('a.test');
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = await open(wrapper, 'Globex');
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });
});

describe('renaming a company', () => {
  const open = async (wrapper: W, name = 'Acme') => {
    await row(wrapper, name).get('[data-part="rename"]').trigger('click');
    return dialogOf(wrapper, es.config.companies.renameTitle.replace('{company}', name));
  };

  it('names the company, starts on its name, sends the new one trimmed and closes', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper, 'Globex');
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Globex');
    await dialog.get('input').setValue('  Globex Corp ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'company.rename', companyId: 'c2', name: 'Globex Corp' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('labels the button with the company it renames, for who cannot see the row', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Acme').get('[data-part="rename"]').attributes('aria-label')).toBe(es.config.companies.renameOf.replace('{company}', 'Acme'));
    wrapper.unmount();
  });

  it('just closes when the name did not change, asking nothing', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue(' Acme ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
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

  it('stays open with what was typed and says why when the name is taken', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'COMPANY_NAME_TAKEN' })) });
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('Globex');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.COMPANY_NAME_TAKEN);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Globex');
    wrapper.unmount();
  });

  it('starts from the current name each time it is opened', async () => {
    const { wrapper } = make();
    let dialog = await open(wrapper);
    await dialog.get('input').setValue('Something else');
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = await open(wrapper);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Acme');
    wrapper.unmount();
  });
});

describe('removing a domain', () => {
  const remove = (wrapper: W, company: string, domain: string) => row(wrapper, company).findAll('[data-part="domain"]').find((chip) => chip.text() === domain)!.get('[data-part="remove-domain"]');
  const open = async (wrapper: W, company = 'Acme', domain = 'acme.test') => {
    await remove(wrapper, company, domain).trigger('click');
    return dialogOf(wrapper, es.config.companies.removeDomainTitle.replace('{domain}', domain));
  };

  it('puts a remove button on each domain, labelled with the domain and the company', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Acme').findAll('[data-part="remove-domain"]').map((b) => b.attributes('aria-label'))).toEqual([
      es.config.companies.removeDomainOf.replace('{domain}', 'acme.test').replace('{company}', 'Acme'),
      es.config.companies.removeDomainOf.replace('{domain}', 'acme.example').replace('{company}', 'Acme'),
    ]);
    expect(row(wrapper, 'Globex').find('[data-part="remove-domain"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('asks first, in words that say what stays: nothing is sent until the admin confirms', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    expect(dialog.text()).toContain(es.config.companies.removeDomainText.replace('{domain}', 'acme.test').replace('{company}', 'Acme'));
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('sends the removal of that domain of that company on confirming, and closes', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper, 'Acme', 'acme.example');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'company.removeDomain', companyId: 'c1', domain: 'acme.example' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('sends nothing when the admin cancels', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('[data-part="cancel"]').trigger('click');
    expect(submit).not.toHaveBeenCalled();
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('stays open and says why when the API refuses', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'COMPANY_NOT_FOUND' })) });
    const dialog = await open(wrapper);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.COMPANY_NOT_FOUND);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });
});
