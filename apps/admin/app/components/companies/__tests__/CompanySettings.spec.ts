// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Company } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import CompanySettings from '../CompanySettings.vue';

/** The settings of one company, on its page (ADR-0032: the platform admin keeps the registry): its name and its e-mail domains. Creating a company stays on the list. */
const acme: Company = { id: 'c1', name: 'Acme', domains: ['acme.test', 'acme.example'] };
const globex: Company = { id: 'c2', name: 'Globex', domains: [] };
const ok: ConfigOutcome = { ok: true };

function make(options: { company?: Company; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const wrapper = mount(CompanySettings, { props: { company: options.company ?? acme, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;

describe('the settings of a company', () => {
  it('says its name and lists its domains, each one removable', () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="company-name"]').text()).toBe('Acme');
    expect(wrapper.findAll('[data-part="domain"]').map((d) => d.text())).toEqual(['acme.test', 'acme.example']);
    expect(wrapper.find('[data-part="new-company"]').exists()).toBe(false); // creating stays on the list
    wrapper.unmount();
  });
});

describe('adding a domain', () => {
  const open = async (wrapper: W, name = 'Acme') => {
    await wrapper.get('[data-part="add-domain"]').trigger('click');
    return dialogOf(wrapper, es.config.companies.domainTitle.replace('{company}', name));
  };

  // ADR-0092 §6: adding a domain links the contacts of it that have no company, and their non-closed tickets without company take it too.
  it('warns that the contacts of the domain without company, and their non-closed tickets without company, will take this company', async () => {
    const { wrapper } = make({ company: globex });
    const dialog = await open(wrapper, 'Globex');
    expect(dialog.get('[data-part="domain-link-notice"]').text()).toBe(es.config.companies.domainLinkNotice);
    wrapper.unmount();
  });

  it('names the company, sends the domain trimmed and closes', async () => {
    const { wrapper, submit } = make({ company: globex });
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
    dialog = await open(wrapper);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });
});

describe('renaming a company', () => {
  const open = async (wrapper: W, name = 'Acme') => {
    await wrapper.get('[data-part="rename"]').trigger('click');
    return dialogOf(wrapper, es.config.companies.renameTitle.replace('{company}', name));
  };

  it('names the company, starts on its name, sends the new one trimmed and closes', async () => {
    const { wrapper, submit } = make({ company: globex });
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
    expect(wrapper.get('[data-part="rename"]').attributes('aria-label')).toBe(es.config.companies.renameOf.replace('{company}', 'Acme'));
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
  const remove = (wrapper: W, domain: string) => wrapper.findAll('[data-part="domain"]').find((chip) => chip.text() === domain)!.get('[data-part="remove-domain"]');
  const open = async (wrapper: W, domain = 'acme.test') => {
    await remove(wrapper, domain).trigger('click');
    return dialogOf(wrapper, es.config.companies.removeDomainTitle.replace('{domain}', domain));
  };

  it('puts a remove button on each domain, labelled with the domain and the company', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="remove-domain"]').map((b) => b.attributes('aria-label'))).toEqual([
      es.config.companies.removeDomainOf.replace('{domain}', 'acme.test').replace('{company}', 'Acme'),
      es.config.companies.removeDomainOf.replace('{domain}', 'acme.example').replace('{company}', 'Acme'),
    ]);
    wrapper.unmount();
    const { wrapper: none } = make({ company: globex });
    expect(none.find('[data-part="remove-domain"]').exists()).toBe(false);
    expect(none.get('[data-part="no-domains"]').text()).toBe(es.config.companies.noDomains);
    none.unmount();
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
    const dialog = await open(wrapper, 'acme.example');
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
