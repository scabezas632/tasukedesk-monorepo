// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import IdentityPanel from '../IdentityPanel.vue';

const configured = { issuer: 'https://acme.test', jwksHost: 'keys.acme.test', algorithms: ['ES256', 'RS256'] };
const ok: ConfigOutcome = { ok: true };

function make(identity: typeof configured | null = configured, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok))) {
  const wrapper = mount(IdentityPanel, { props: { productId: 'p', identity, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const dialog = (wrapper: W) => wrapper.get('dialog');
const field = (wrapper: W, part: string) => dialog(wrapper).get(`[data-part="${part}"] input`);

describe('the customer identity of a product', () => {
  it('shows the issuer, the host of the keys and the algorithms, and nothing else', () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="issuer"]').text()).toBe('https://acme.test');
    expect(wrapper.get('[data-part="jwks-host"]').text()).toBe('keys.acme.test');
    expect(wrapper.get('[data-part="algorithms"]').text()).toBe('ES256, RS256');
    expect(wrapper.text()).not.toMatch(/jwks\.json|\?token|https:\/\/keys/);
    wrapper.unmount();
  });

  it('says the usual algorithms apply when none are set', () => {
    const { wrapper } = make({ ...configured, algorithms: [] });
    expect(wrapper.get('[data-part="algorithms"]').text()).toBe(es.config.identity.algorithmsDefault);
    wrapper.unmount();
  });

  it('teaches what it is for when it is not configured, and offers to configure it', () => {
    const { wrapper } = make(null);
    expect(wrapper.text()).toContain(es.config.identity.empty.title);
    expect(wrapper.find('[data-part="issuer"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="configure"]').text()).toBe('Configurar');
    wrapper.unmount();
  });
});

describe('configuring it', () => {
  it('starts with the current issuer and an empty address of the keys, which is never shown, and says so', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="configure"]').trigger('click');
    expect((field(wrapper, 'issuer-input').element as HTMLInputElement).value).toBe('https://acme.test');
    expect((field(wrapper, 'jwks-uri-input').element as HTMLInputElement).value).toBe('');
    expect(dialog(wrapper).text()).toContain(es.config.identity.dialog.jwksHint);
    wrapper.unmount();
  });

  it('sends the issuer, the address and the chosen algorithms, trimmed', async () => {
    const { wrapper, submit } = make(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue(' https://shop.test ');
    await field(wrapper, 'jwks-uri-input').setValue(' https://shop.test/.well-known/jwks.json ');
    await dialog(wrapper).get('input[type="checkbox"][value="ES256"]').setValue(true);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'identity.configure', productId: 'p', issuer: 'https://shop.test', jwksUri: 'https://shop.test/.well-known/jwks.json', algorithms: ['ES256'] });
    wrapper.unmount();
  });

  it('sends no algorithms when none are ticked', async () => {
    const { wrapper, submit } = make(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('https://shop.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'identity.configure', productId: 'p', issuer: 'https://shop.test', jwksUri: 'https://shop.test/jwks' });
    wrapper.unmount();
  });

  it('names the field that is wrong and asks nothing of the API', async () => {
    const { wrapper, submit } = make(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('   ');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks');
    await dialog(wrapper).get('form').trigger('submit');
    expect(dialog(wrapper).text()).toContain(es.config.identity.dialog.issuerInvalid);
    await field(wrapper, 'issuer-input').setValue('https://shop.test');
    await field(wrapper, 'jwks-uri-input').setValue('not a url');
    await dialog(wrapper).get('form').trigger('submit');
    expect(dialog(wrapper).text()).toContain(es.config.identity.dialog.jwksInvalid);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says the issuer is taken by another product when the API says so, keeping the dialog open', async () => {
    const { wrapper } = make(null, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'CUSTOMER_ISSUER_TAKEN' })));
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('https://shop.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(dialog(wrapper).get('[data-part="error"]').text()).toBe(es.errors.CUSTOMER_ISSUER_TAKEN);
    expect((dialog(wrapper).element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });

  it('does not keep the address of the keys it was given, which can carry a secret, once the dialog is closed', async () => {
    const { wrapper } = make(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('https://shop.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks?token=secret');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect((field(wrapper, 'jwks-uri-input').element as HTMLInputElement).value).toBe('');
    expect(wrapper.html()).not.toContain('token=secret');

    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks?token=other');
    await dialog(wrapper).get('[data-part="cancel"]').trigger('click');
    expect((field(wrapper, 'jwks-uri-input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });
});
