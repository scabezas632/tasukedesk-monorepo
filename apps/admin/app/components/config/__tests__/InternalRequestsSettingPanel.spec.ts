// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import InternalRequestsSettingPanel from '../InternalRequestsSettingPanel.vue';

function make(receives: boolean, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: true }))) {
  const wrapper = mount(InternalRequestsSettingPanel, { props: { productId: 'p1', productName: 'TI', receives, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
const switchOf = (wrapper: ReturnType<typeof make>['wrapper']) => wrapper.get('[data-part="internal-requests"] [role="switch"]');

/** ADR-0110 §1: «Recibe solicitudes internas», off by default, on the product's general configuration; the API decides who may change it. */
describe('whether a product receives internal requests', () => {
  it('shows the setting as it is saved, with what it means', () => {
    const { wrapper } = make(false);
    expect(switchOf(wrapper).attributes('aria-checked')).toBe('false');
    expect(switchOf(wrapper).text()).toBe(es.config.internalRequests.label);
    expect(wrapper.text()).toContain('Los agentes de otros productos pueden abrir una solicitud a TI desde sus tickets');
    expect(make(true).wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('turns it on and off for the product', async () => {
    const off = make(false);
    await switchOf(off.wrapper).trigger('click');
    await flushPromises();
    expect(off.submit).toHaveBeenCalledWith({ kind: 'product.internalRequests', productId: 'p1', receivesInternalRequests: true });
    off.wrapper.unmount();

    const on = make(true);
    await switchOf(on.wrapper).trigger('click');
    await flushPromises();
    expect(on.submit).toHaveBeenCalledWith({ kind: 'product.internalRequests', productId: 'p1', receivesInternalRequests: false });
    on.wrapper.unmount();
  });

  it('says why the API refused the change and keeps showing what is saved', async () => {
    const { wrapper } = make(false, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' })));
    await switchOf(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="internal-requests-error"]').text()).toContain(es.errors.PRODUCT_ADMINISTRATION_NOT_ALLOWED);
    expect(switchOf(wrapper).attributes('aria-checked')).toBe('false');
    wrapper.unmount();
  });
});
