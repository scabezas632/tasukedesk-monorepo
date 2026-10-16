// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import ProductNamePanel from '../ProductNamePanel.vue';

function make(submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: true }))) {
  const wrapper = mount(ProductNamePanel, { props: { productId: 'p1', productName: 'iBuilder', prefix: 'IBU', submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
const dialogOf = (wrapper: ReturnType<typeof make>['wrapper']) => wrapper.findAll('dialog').find((d) => d.text().includes('Renombrar iBuilder'))!;

describe('the general data of a product, for its administrator', () => {
  it('names the section, shows the name and the prefix, and says the prefix never changes', () => {
    const { wrapper } = make();
    expect(wrapper.get('h2').text()).toBe(es.config.general.title);
    expect(wrapper.get('[data-part="product-name"]').text()).toBe('iBuilder');
    expect(wrapper.get('[data-part="prefix"]').text()).toContain('IBU');
    expect(wrapper.text()).toContain(es.config.general.prefixFixed);
    wrapper.unmount();
  });

  it('renames the product from its current name, trimmed, and says later e-mails and the widget use the new one', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="rename-product"]').trigger('click');
    const dialog = dialogOf(wrapper);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('iBuilder');
    expect(dialog.text()).toContain(es.config.general.renameText);
    await dialog.get('input').setValue(' iBuilder Cloud ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'product.rename', productId: 'p1', name: 'iBuilder Cloud' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('asks for nothing when the name did not change, and says a blank name is not one', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="rename-product"]').trigger('click');
    const dialog = dialogOf(wrapper);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    await wrapper.get('[data-part="rename-product"]').trigger('click');
    await dialog.get('input').setValue('  ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    expect(dialog.text()).toContain(es.config.name.empty);
    wrapper.unmount();
  });

  it('says a refusal of the API in words, in the dialog', async () => {
    const { wrapper } = make(vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' })));
    await wrapper.get('[data-part="rename-product"]').trigger('click');
    const dialog = dialogOf(wrapper);
    await dialog.get('input').setValue('Otro');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.PRODUCT_ADMINISTRATION_NOT_ALLOWED);
    wrapper.unmount();
  });
});
