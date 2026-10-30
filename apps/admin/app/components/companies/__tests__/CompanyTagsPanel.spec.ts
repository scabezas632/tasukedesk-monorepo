// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import { EMPTY_DIRECTORY, createLookup } from '../../../utils/directory';
import CompanyTagsPanel from '../CompanyTagsPanel.vue';

const portal = createLookup({
  ...EMPTY_DIRECTORY,
  tags: [
    { id: 'tg-churn', productId: 'p1', name: 'Riesgo de churn', color: 'red', archived: false },
    { id: 'tg-vip', productId: 'p1', name: 'VIP', color: null, archived: false },
    { id: 'tg-old', productId: 'p1', name: 'Migración', color: null, archived: true },
  ],
});
const entries = [
  { productId: 'p1', productName: 'Portal de obras', tagIds: ['tg-old', 'tg-churn'] },
  { productId: 'p2', productName: 'Bodega', tagIds: [] },
];

afterEach(() => {
  document.body.innerHTML = '';
});
const make = (administers: (productId: string) => boolean = () => false, submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve({ ok: true }))) => ({
  wrapper: mount(CompanyTagsPanel, { props: { companyId: 'co1', entries, lookups: new Map([['p1', portal]]), administers, submit }, attachTo: document.body }),
  submit,
});
const productRow = (wrapper: ReturnType<typeof make>['wrapper'], id: string) => wrapper.get(`[data-product-id="${id}"]`);

describe('the tags of a company (ADR-0091 §3)', () => {
  it('shows the tags it has in each product by name, an archived one marked, and «Sin etiquetas» where it has none', () => {
    const { wrapper } = make();
    expect(productRow(wrapper, 'p1').findAll('[data-part="tag-name"]').map((name) => name.text())).toEqual(['Migración', 'Riesgo de churn']);
    expect(productRow(wrapper, 'p1').text()).toContain(es.tags.archivedSuffix);
    expect(productRow(wrapper, 'p2').text()).toContain(es.companies.tags.none);
  });

  it('lets only the administrator of a product change its set', () => {
    const { wrapper } = make((productId) => productId === 'p1');
    expect(productRow(wrapper, 'p1').find('[data-part="edit-company-tags"]').exists()).toBe(true);
    expect(productRow(wrapper, 'p2').find('[data-part="edit-company-tags"]').exists()).toBe(false);
    expect(make().wrapper.find('[data-part="edit-company-tags"]').exists()).toBe(false);
  });

  it('offers the active tags and the archived one it still has, and sends the whole set', async () => {
    const { wrapper, submit } = make(() => true);
    await productRow(wrapper, 'p1').get('[data-part="edit-company-tags"]').trigger('click');
    const choices = wrapper.get('[data-part="company-tag-choices"]');
    expect(choices.findAll('label').map((label) => label.text())).toEqual(['Migración (archivada)', 'Riesgo de churn', 'VIP']);
    const box = (label: string) => choices.findAll('.check').find((row) => row.text() === label)!.get('input');
    await box('Migración (archivada)').setValue(false);
    await box('VIP').setValue(true);
    await wrapper.findAll('form').at(0)!.trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'companyTags.set', productId: 'p1', companyId: 'co1', tagIds: ['tg-churn', 'tg-vip'] });
  });

  it('says why the API refused, next to the choice it keeps', async () => {
    const { wrapper } = make(() => true, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'COMPANY_TAG_NOT_AVAILABLE' })));
    await productRow(wrapper, 'p1').get('[data-part="edit-company-tags"]').trigger('click');
    await wrapper.get('[data-part="company-tag-choices"] input').setValue(false);
    await wrapper.findAll('form').at(0)!.trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.COMPANY_TAG_NOT_AVAILABLE);
  });
});
