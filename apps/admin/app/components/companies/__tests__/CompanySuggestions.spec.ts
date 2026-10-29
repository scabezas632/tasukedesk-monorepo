// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompanySuggestion } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { i18n } from '../../../test-support/setup';
import type { CreatedFromSuggestion, PendingCompany, SuggestedCompany } from '../../../utils/company-suggestions';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import CompanySuggestions from '../CompanySuggestions.vue';

/** ADR-0092 §3, §6: the suggestions of companies, for the organization's administrator: a domain and how many contacts of it have no company, nothing else. */
const suggested: CompanySuggestion[] = [
  { domain: 'acme.cl', contactCount: 12, dismissed: false },
  { domain: 'soporte.globex.com', contactCount: 1, dismissed: false },
];
const ok: ConfigOutcome = { ok: true };
const t = i18n.global.t;

interface Options {
  suggestions?: CompanySuggestion[];
  view?: 'suggested' | 'dismissed';
  status?: 'loading' | 'ready' | 'error';
  errorCode?: string;
  hasMore?: boolean;
  loadMoreError?: string;
  submit?: (action: ConfigAction) => Promise<ConfigOutcome>;
  createCompany?: (suggestion: string, input: SuggestedCompany) => Promise<CreatedFromSuggestion>;
  pendingCompanies?: Readonly<Record<string, PendingCompany>>;
}

function make(options: Options = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const createCompany = options.createCompany ?? vi.fn(() => Promise.resolve<CreatedFromSuggestion>({ ok: true, companyId: 'c1' }));
  const wrapper = mount(CompanySuggestions, {
    props: {
      suggestions: options.suggestions ?? suggested,
      view: options.view ?? 'suggested',
      status: options.status ?? 'ready',
      errorCode: options.errorCode,
      hasMore: options.hasMore ?? false,
      loadingMore: false,
      loadMoreError: options.loadMoreError,
      submit,
      createCompany,
      pendingCompanies: options.pendingCompanies ?? {},
    },
    attachTo: document.body,
  });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn>, createCompany: createCompany as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const rowOf = (wrapper: W, domain: string) => wrapper.findAll('[data-part="suggestion"]').find((row) => row.text().includes(domain))!;
const createDialog = (wrapper: W) => wrapper.findAll('dialog').find((d) => d.text().includes(es.config.companies.createTitle))!;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the company suggestions', () => {
  it('says, for each domain, how many contacts of it have no company, and nothing else about them', () => {
    const { wrapper } = make();
    const sentences = wrapper.findAll('[data-part="suggestion-text"]').map((s) => s.text());
    expect(sentences).toEqual([
      t('config.companies.suggestions.count', { count: 12, domain: 'acme.cl' }, 12),
      t('config.companies.suggestions.count', { count: 1, domain: 'soporte.globex.com' }, 1),
    ]);
    expect(sentences[0]).toBe('12 contactos de acme.cl sin empresa');
    expect(sentences[1]).toBe('1 contacto de soporte.globex.com sin empresa');
    expect(wrapper.find('a').exists()).toBe(false); // no way to the contacts: the administrator of the organization has no view of them
    wrapper.unmount();
  });

  it('offers to create a company or dismiss each suggestion, with names that say which domain', () => {
    const { wrapper } = make();
    const row = rowOf(wrapper, 'acme.cl');
    expect(row.get('[data-part="create-from-suggestion"]').attributes('aria-label')).toBe(t('config.companies.suggestions.createOf', { domain: 'acme.cl' }));
    expect(row.get('[data-part="dismiss-suggestion"]').attributes('aria-label')).toBe(t('config.companies.suggestions.dismissOf', { domain: 'acme.cl' }));
    expect(row.find('[data-part="restore-suggestion"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens the creation of a company with the first label of the domain as an editable name, the domain, and what adding it does', async () => {
    const { wrapper } = make();
    await rowOf(wrapper, 'soporte.globex.com').get('[data-part="create-from-suggestion"]').trigger('click');
    const dialog = createDialog(wrapper);
    expect(dialog.attributes('open')).toBeDefined();
    expect((dialog.get('[data-part="suggested-name"] input').element as HTMLInputElement).value).toBe('Soporte');
    expect((dialog.get('[data-part="suggested-domain"] input').element as HTMLInputElement).value).toBe('soporte.globex.com');
    expect(dialog.get('[data-part="domain-link-notice"]').text()).toBe(es.config.companies.domainLinkNotice);
    wrapper.unmount();
  });

  it('creates the company with the name as edited and the domain, and closes when it worked', async () => {
    const { wrapper, createCompany } = make();
    await rowOf(wrapper, 'acme.cl').get('[data-part="create-from-suggestion"]').trigger('click');
    const dialog = createDialog(wrapper);
    await dialog.get('[data-part="suggested-name"] input').setValue('  Acme Chile  ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(createCompany).toHaveBeenCalledWith('acme.cl', { name: 'Acme Chile', domain: 'acme.cl' });
    expect(createDialog(wrapper).attributes('open')).toBeUndefined();
    wrapper.unmount();
  });

  it('refuses an empty name before asking the API', async () => {
    const { wrapper, createCompany } = make();
    await rowOf(wrapper, 'acme.cl').get('[data-part="create-from-suggestion"]').trigger('click');
    const dialog = createDialog(wrapper);
    await dialog.get('[data-part="suggested-name"] input').setValue('   ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(createCompany).not.toHaveBeenCalled();
    expect(dialog.text()).toContain(es.config.name.empty);
    wrapper.unmount();
  });

  it('says why in words when the API refuses, and stays open with what was typed', async () => {
    const createCompany = vi.fn(() => Promise.resolve<CreatedFromSuggestion>({ ok: false, code: 'COMPANY_NAME_TAKEN' }));
    const { wrapper } = make({ createCompany });
    await rowOf(wrapper, 'acme.cl').get('[data-part="create-from-suggestion"]').trigger('click');
    await createDialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    const dialog = createDialog(wrapper);
    expect(dialog.attributes('open')).toBeDefined();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.COMPANY_NAME_TAKEN);
    expect((dialog.get('[data-part="suggested-name"] input').element as HTMLInputElement).value).toBe('Acme');
    wrapper.unmount();
  });

  it('when the company was created and the domain refused, retries the domain only, on that company, and the name can no longer change', async () => {
    const mounted: { wrapper?: W } = {};
    const createCompany = vi
      .fn<(suggestion: string, input: SuggestedCompany) => Promise<CreatedFromSuggestion>>()
      .mockImplementationOnce(async () => {
        // The page keeps the created company per suggestion and hands it back.
        await mounted.wrapper!.setProps({ pendingCompanies: { 'acme.cl': { companyId: 'c9', name: 'Acme' } } });
        return { ok: false, code: 'COMPANY_DOMAIN_TAKEN', companyId: 'c9' };
      })
      .mockResolvedValueOnce({ ok: true, companyId: 'c9' });
    const { wrapper } = make({ createCompany });
    mounted.wrapper = wrapper;
    await rowOf(wrapper, 'acme.cl').get('[data-part="create-from-suggestion"]').trigger('click');
    await createDialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(createDialog(wrapper).get('[data-part="suggested-name"] input').attributes('disabled')).toBeDefined();
    await createDialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(createCompany).toHaveBeenLastCalledWith('acme.cl', { name: 'Acme', domain: 'acme.cl' });
    expect(createDialog(wrapper).attributes('open')).toBeUndefined();
    wrapper.unmount();
  });

  // R3-partial-create-lost-on-reopen: closing the dialog after the domain was refused must not lose the created company, or a new try creates it again (COMPANY_NAME_TAKEN).
  it('reopened for a suggestion whose company was created without its domain, resumes adding the domain to it, with its name locked', async () => {
    const { wrapper, createCompany } = make({ pendingCompanies: { 'acme.cl': { companyId: 'c9', name: 'Acme Chile' } } });
    await rowOf(wrapper, 'acme.cl').get('[data-part="create-from-suggestion"]').trigger('click');
    const dialog = createDialog(wrapper);
    const name = dialog.get('[data-part="suggested-name"] input');
    expect((name.element as HTMLInputElement).value).toBe('Acme Chile');
    expect(name.attributes('disabled')).toBeDefined();
    expect(dialog.text()).toContain(es.config.companies.suggestions.nameKept);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(createCompany).toHaveBeenCalledWith('acme.cl', { name: 'Acme Chile', domain: 'acme.cl' });
    wrapper.unmount();
  });

  it('opens another suggestion as a new company, whatever was created for the first one', async () => {
    const { wrapper } = make({ pendingCompanies: { 'acme.cl': { companyId: 'c9', name: 'Acme Chile' } } });
    await rowOf(wrapper, 'soporte.globex.com').get('[data-part="create-from-suggestion"]').trigger('click');
    const name = createDialog(wrapper).get('[data-part="suggested-name"] input');
    expect((name.element as HTMLInputElement).value).toBe('Soporte');
    expect(name.attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('dismisses a suggestion by its domain', async () => {
    const { wrapper, submit } = make();
    await rowOf(wrapper, 'acme.cl').get('[data-part="dismiss-suggestion"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'companySuggestion.dismiss', domain: 'acme.cl' });
    wrapper.unmount();
  });

  it('lists the dismissed ones apart, each with the way to restore it and no way to create from it', async () => {
    const dismissed: CompanySuggestion[] = [{ domain: 'juanperez.cl', contactCount: 2, dismissed: true }];
    const { wrapper, submit } = make({ suggestions: dismissed, view: 'dismissed' });
    const row = rowOf(wrapper, 'juanperez.cl');
    expect(row.find('[data-part="create-from-suggestion"]').exists()).toBe(false);
    expect(row.find('[data-part="dismiss-suggestion"]').exists()).toBe(false);
    await row.get('[data-part="restore-suggestion"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'companySuggestion.restore', domain: 'juanperez.cl' });
    wrapper.unmount();
  });

  it('says in words why a dismissal or a restoration was refused', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'COMPANY_SUGGESTION_NOT_FOUND' }));
    const { wrapper } = make({ submit });
    await rowOf(wrapper, 'acme.cl').get('[data-part="dismiss-suggestion"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="suggestion-error"]').text()).toBe(es.errors.COMPANY_SUGGESTION_NOT_FOUND);
    wrapper.unmount();
  });

  it('switches between the suggested and the dismissed ones', async () => {
    const { wrapper } = make();
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((tab) => tab.text())).toEqual([es.config.companies.suggestions.tabs.suggested, es.config.companies.suggestions.tabs.dismissed]);
    await tabs[1]!.trigger('click');
    expect(wrapper.emitted('update:view')).toEqual([['dismissed']]);
    wrapper.unmount();
  });

  it.each([
    ['suggested', es.config.companies.suggestions.empty.title],
    ['dismissed', es.config.companies.suggestions.emptyDismissed.title],
  ] as const)('says when there is nothing %s', (view, title) => {
    const { wrapper } = make({ suggestions: [], view });
    expect(wrapper.text()).toContain(title);
    wrapper.unmount();
  });

  it('offers the next page while there is one, even when this page brought nothing to show', async () => {
    const { wrapper } = make({ suggestions: [], view: 'dismissed', hasMore: true });
    expect(wrapper.text()).not.toContain(es.config.companies.suggestions.emptyDismissed.title);
    await wrapper.get('[data-part="load-more"]').trigger('click');
    expect(wrapper.emitted('load-more')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says the next page could not be read, and offers to try again', () => {
    const { wrapper } = make({ hasMore: true, loadMoreError: 'API_UNREACHABLE' });
    expect(wrapper.get('[data-part="load-more-error"]').text()).toBe(es.platform.more.failed);
    expect(wrapper.get('[data-part="load-more"]').text()).toBe(es.platform.more.retry);
    wrapper.unmount();
  });

  it('shows that it is loading, and why it could not read the suggestions, with a retry', async () => {
    const loading = make({ status: 'loading', suggestions: [] });
    expect(loading.wrapper.find('[data-part="suggestions-loading"]').exists()).toBe(true);
    loading.wrapper.unmount();
    const failed = make({ status: 'error', errorCode: 'API_UNREACHABLE', suggestions: [] });
    expect(failed.wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    await failed.wrapper.get('[data-part="suggestions-retry"]').trigger('click');
    expect(failed.wrapper.emitted('retry')).toHaveLength(1);
    failed.wrapper.unmount();
  });
});
