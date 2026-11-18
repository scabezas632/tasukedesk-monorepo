// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import IdentityPanel from '../IdentityPanel.vue';

const configured = { issuer: 'https://acme.test', keySource: 'JWKS' as 'JWKS' | 'PUBLIC_KEYS', jwksHost: 'keys.acme.test', publicKeyIds: [] as string[], algorithms: ['ES256', 'RS256'], allowedOrigins: [] as string[] };
const ok: ConfigOutcome = { ok: true };

function make(identity: typeof configured | null = configured, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok))) {
  const wrapper = mount(IdentityPanel, { props: { productId: 'p', identity, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const dialog = (wrapper: W) => wrapper.get('dialog');
const field = (wrapper: W, part: string) => dialog(wrapper).get(`[data-part="${part}"] input, [data-part="${part}"] textarea, [data-part="${part}"] select`);

describe('the customer identity of a product', () => {
  it('shows the issuer, the host of the keys and the algorithms, and nothing else', () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="issuer"]').text()).toBe('https://acme.test');
    expect(wrapper.get('[data-part="jwks-host"]').text()).toBe('keys.acme.test');
    expect(wrapper.get('[data-part="algorithms"]').text()).toBe('ES256, RS256');
    expect(wrapper.text()).not.toMatch(/jwks\.json|\?token|https:\/\/keys/);
    wrapper.unmount();
  });

  // ADR-0023, ADR-0044: a product that configured its keys is read by their ids; there is no host to show.
  it('shows the ids of the configured keys instead of a host', () => {
    const { wrapper } = make({ ...configured, keySource: 'PUBLIC_KEYS', jwksHost: '', publicKeyIds: ['ed-1', 'ed-2'] });
    expect(wrapper.get('[data-part="key-source"]').text()).toBe(es.config.identity.keySourceKeys);
    expect(wrapper.get('[data-part="public-key-ids"]').text()).toBe('ed-1, ed-2');
    expect(wrapper.find('[data-part="jwks-host"]').exists()).toBe(false);
    wrapper.unmount();
  });

  // ADR-0044: the origins whose pages may use the widget; none means it cannot be used from a page on another site.
  it('lists the allowed origins of the widget, and says so when there are none', () => {
    const allowing = make({ ...configured, allowedOrigins: ['https://app.acme.test', 'http://localhost:3523'] });
    expect(allowing.wrapper.findAll('[data-part="allowed-origins"] li').map((item) => item.text())).toEqual(['https://app.acme.test', 'http://localhost:3523']);
    allowing.wrapper.unmount();
    const none = make();
    expect(none.wrapper.get('[data-part="allowed-origins"]').text()).toBe(es.config.identity.allowedOriginsNone);
    none.wrapper.unmount();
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
    await dialog(wrapper).get('input[type="checkbox"][value="RS256"]').setValue(false);
    await dialog(wrapper).get('input[type="checkbox"][value="EdDSA"]').setValue(false);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'identity.configure', productId: 'p', issuer: 'https://shop.test', jwksUri: 'https://shop.test/.well-known/jwks.json', algorithms: ['ES256'], allowedOrigins: [] });
    wrapper.unmount();
  });

  // F76: leaving the field out means "all of them" for the API (an empty list is refused), so "none ticked" must never be sent as nothing.
  it('starts with the three algorithms ticked for a new configuration, and with the ones the product has for a configured one', async () => {
    const fresh = make(null);
    await fresh.wrapper.get('[data-part="configure"]').trigger('click');
    const ticked = (w: ReturnType<typeof make>['wrapper']) => w.findAll('dialog input[type="checkbox"]').map((box) => [(box.element as HTMLInputElement).value, (box.element as HTMLInputElement).checked]);
    expect(ticked(fresh.wrapper)).toEqual([['ES256', true], ['RS256', true], ['EdDSA', true]]);
    fresh.wrapper.unmount();
    const configuredPanel = make();
    await configuredPanel.wrapper.get('[data-part="configure"]').trigger('click');
    expect(ticked(configuredPanel.wrapper)).toEqual([['ES256', true], ['RS256', true], ['EdDSA', false]]);
    configuredPanel.wrapper.unmount();
  });

  it('sends the three algorithms, explicitly, when nothing was changed', async () => {
    const { wrapper, submit } = make(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('https://shop.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'identity.configure', productId: 'p', issuer: 'https://shop.test', jwksUri: 'https://shop.test/jwks', algorithms: ['ES256', 'RS256', 'EdDSA'], allowedOrigins: [] });
    wrapper.unmount();
  });

  it('asks for at least one algorithm when all were unticked, and asks nothing of the API', async () => {
    const { wrapper, submit } = make(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('https://shop.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks');
    for (const algorithm of ['ES256', 'RS256', 'EdDSA']) await dialog(wrapper).get(`input[type="checkbox"][value="${algorithm}"]`).setValue(false);
    await dialog(wrapper).get('form').trigger('submit');
    expect(dialog(wrapper).get('[data-part="algorithms-error"]').text()).toBe(es.config.identity.dialog.algorithmsInvalid);
    expect(submit).not.toHaveBeenCalled();
    await dialog(wrapper).get('input[type="checkbox"][value="RS256"]').setValue(true);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ algorithms: ['RS256'] }));
    wrapper.unmount();
  });

  // F85: the message was kept after the field was fixed; and a product the panel was not told about (undefined) is a new configuration like null.
  it('drops the algorithms message as soon as one is ticked again', async () => {
    const { wrapper } = make(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('https://shop.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://shop.test/jwks');
    for (const algorithm of ['ES256', 'RS256', 'EdDSA']) await dialog(wrapper).get(`input[type="checkbox"][value="${algorithm}"]`).setValue(false);
    await dialog(wrapper).get('form').trigger('submit');
    expect(dialog(wrapper).find('[data-part="algorithms-error"]').exists()).toBe(true);
    await dialog(wrapper).get('input[type="checkbox"][value="EdDSA"]').setValue(true);
    expect(dialog(wrapper).find('[data-part="algorithms-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens with the three ticked when the product has no identity yet, whether it says null or says nothing', async () => {
    const wrapper = mount(IdentityPanel, { props: { productId: 'p', identity: undefined, submit: vi.fn() }, attachTo: document.body }); // `make` would fill in its default
    await wrapper.get('[data-part="configure"]').trigger('click');
    expect(dialog(wrapper).findAll('input[type="checkbox"]').map((box) => (box.element as HTMLInputElement).checked)).toEqual([true, true, true]);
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

  it('sends the public keys pasted instead of an address, and no address', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'key-source-input').setValue('PUBLIC_KEYS');
    expect(dialog(wrapper).find('[data-part="jwks-uri-input"]').exists()).toBe(false);
    await field(wrapper, 'public-keys-input').setValue('{"keys":[{"kid":"ed-1","kty":"OKP","crv":"Ed25519","x":"AAAA"}]}');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ publicKeys: [{ kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: 'AAAA' }] }));
    expect(submit.mock.calls[0]?.[0]).not.toHaveProperty('jwksUri');
    wrapper.unmount();
  });

  it('starts with the current allowed origins, one per line, and sends what is typed', async () => {
    const { wrapper, submit } = make({ ...configured, allowedOrigins: ['https://app.acme.test'] });
    await wrapper.get('[data-part="configure"]').trigger('click');
    expect((field(wrapper, 'allowed-origins-input').element as HTMLTextAreaElement).value).toBe('https://app.acme.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://acme.test/jwks');
    await field(wrapper, 'allowed-origins-input').setValue('https://app.acme.test\nhttp://localhost:3523');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ allowedOrigins: ['https://app.acme.test', 'http://localhost:3523'] }));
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

// ADR-0116 §1: a product group has a customer identity of its own, configured with the same form and sent to the group.
describe('the customer identity of a product group', () => {
  function makeGroup(identity: typeof configured | null, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok))) {
    const wrapper = mount(IdentityPanel, { props: { groupId: 'g', identity, submit }, attachTo: document.body });
    return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
  }

  it('teaches what it is for when the group verifies nobody yet', () => {
    const { wrapper } = makeGroup(null);
    expect(wrapper.text()).toContain(es.platform.productGroups.identity.empty.title);
    expect(wrapper.text()).toContain(es.platform.productGroups.identity.empty.text);
    expect(wrapper.text()).not.toContain(es.config.identity.empty.title);
    wrapper.unmount();
  });

  it('sends what is typed as the identity of the group, never of a product', async () => {
    const { wrapper, submit } = makeGroup(null);
    await wrapper.get('[data-part="configure"]').trigger('click');
    await field(wrapper, 'issuer-input').setValue('https://suite.test');
    await field(wrapper, 'jwks-uri-input').setValue('https://suite.test/jwks');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.identity', groupId: 'g', issuer: 'https://suite.test', jwksUri: 'https://suite.test/jwks', algorithms: ['ES256', 'RS256', 'EdDSA'], allowedOrigins: [] });
    wrapper.unmount();
  });
});
