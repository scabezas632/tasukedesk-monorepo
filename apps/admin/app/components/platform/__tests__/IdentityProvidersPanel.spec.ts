// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { IdentityProvider } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import IdentityProvidersPanel from '../IdentityProvidersPanel.vue';

const NOW = Date.parse('2026-10-10T12:00:00.000Z');
const at = (days: number): string => new Date(NOW + days * 86_400_000).toISOString();
const provider = (overrides: Partial<IdentityProvider>): IdentityProvider => ({
  id: 'p-oidc',
  slug: 'entra',
  kind: 'OIDC',
  displayName: 'Entra ID',
  managedBy: 'TENANT',
  enabled: true,
  issuer: 'https://login.example.com/v2.0',
  jwksUri: 'https://login.example.com/keys',
  ssoUrl: null,
  createdAt: at(-10),
  clientId: 'tasuke',
  clientAuthMethod: 'client_secret_basic',
  redirectUris: ['https://desk.example.com/auth/oidc/callback'],
  allowedDomains: [],
  jit: { enabled: true, allowedDomains: ['example.com'] },
  ...overrides,
});
const providers: IdentityProvider[] = [
  provider({ id: 'p-env', slug: 'dev-idp', kind: 'BRIDGE', displayName: 'Desarrollo', managedBy: 'ENVIRONMENT', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso', clientId: undefined, clientAuthMethod: undefined, jit: undefined }),
  provider({}),
  provider({
    id: 'p-key',
    slug: 'okta',
    displayName: 'Okta',
    clientAuthMethod: 'private_key_jwt',
    keySetUrl: 'https://api.example.com/v1/auth/oidc/default/okta/jwks',
    jit: { enabled: false, allowedDomains: [] },
    clientKeys: [
      { kid: 'k-retired', createdAt: at(-720), certificateExpiresAt: at(10), signing: false, signsFrom: at(-720) },
      { kid: 'k-old', createdAt: at(-710), certificateExpiresAt: at(20), signing: true, signsFrom: at(-710) },
    ],
  }),
  provider({ id: 'p-off', slug: 'gmail', kind: 'GOOGLE', displayName: 'Gmail', enabled: false, issuer: 'https://accounts.google.com', jit: undefined }),
];

function make(options: { list?: IdentityProvider[]; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const submit = vi.fn(options.submit ?? (() => Promise.resolve<ConfigOutcome>({ ok: true })));
  const wrapper = mount(IdentityProvidersPanel, {
    props: { providers: options.list ?? providers, submit, callbackUrl: 'https://desk.example.com/auth/oidc/callback', now: NOW },
    attachTo: document.body,
  });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, slug: string) => wrapper.get(`tbody tr[data-slug="${slug}"]`);
type Row = ReturnType<typeof row>;
/** Presses an action of a row: editing is in sight, every other one is in the row's "more actions" menu. The dialog it opens is there once the menu gives the focus back. */
const act = async (target: Row, part: string) => {
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="row-menu"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const menuItems = async (target: Row) => {
  await target.get('[data-part="row-menu"]').trigger('click');
  return target.findAll('[data-part="menu-panel"] button').map((button) => button.attributes('data-part'));
};
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.find('h2').text() === title)!;
const submitForm = async (dialog: ReturnType<typeof dialogOf>) => {
  await dialog.get('form').trigger('submit');
  await flushPromises();
};
const field = (dialog: ReturnType<typeof dialogOf>, part: string) => dialog.get(`[data-part="${part}"] input, [data-part="${part}"] textarea, [data-part="${part}"] select`);

describe('the identity providers of the organization', () => {
  it('lists each one with its name, identifier, kind in words and state, never a secret', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Desarrollo', 'Entra ID', 'Okta', 'Gmail']);
    expect(row(wrapper, 'entra').get('[data-part="kind"]').text()).toBe(es.platform.providers.kind.OIDC);
    expect(row(wrapper, 'gmail').get('[data-part="kind"]').text()).toBe(es.platform.providers.kind.GOOGLE);
    expect(row(wrapper, 'entra').get('[data-part="slug"]').text()).toBe('Identificador entra');
    expect(row(wrapper, 'entra').get('[data-part="state"]').text()).toBe(es.platform.providers.enabled);
    expect(row(wrapper, 'gmail').get('[data-part="state"]').text()).toBe(es.platform.providers.disabled);
    wrapper.unmount();
  });

  it('says whether JIT is on only for the kinds that have it (never for personal Google accounts or a bridge)', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'entra').get('[data-part="jit"]').text()).toBe(es.platform.providers.jitOn);
    expect(row(wrapper, 'okta').get('[data-part="jit"]').text()).toBe(es.platform.providers.jitOff);
    expect(row(wrapper, 'gmail').find('[data-part="jit"]').exists()).toBe(false);
    expect(row(wrapper, 'dev-idp').find('[data-part="jit"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('marks a provider of the installation’s configuration and offers nothing to change on it', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'dev-idp').get('[data-part="environment"]').text()).toBe(es.platform.providers.environment);
    expect(row(wrapper, 'dev-idp').get('[data-part="read-only"]').text()).toBe(es.platform.providers.readOnly);
    expect(row(wrapper, 'dev-idp').findAll('button')).toHaveLength(0);
    expect(row(wrapper, 'entra').find('[data-part="environment"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps editing in sight and puts the rest in a menu named for the provider, removing last', async () => {
    const { wrapper } = make();
    expect(row(wrapper, 'okta').findAll('button').map((button) => button.attributes('data-part'))).toEqual(['edit', 'row-menu']);
    expect(row(wrapper, 'okta').get('[data-part="row-menu"]').attributes('aria-label')).toBe('Más acciones de Okta');
    expect(await menuItems(row(wrapper, 'okta'))).toEqual(['keys', 'toggle', 'remove']);
    expect(await menuItems(row(wrapper, 'entra'))).toEqual(['toggle', 'remove']);
    wrapper.unmount();
  });

  it('warns on the row when the certificate of the newest client key expires within 30 days', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'okta').get('[data-part="certificate-warning"]').text()).toBe(es.platform.providers.keys.certificate.expiring);
    expect(row(wrapper, 'entra').find('[data-part="certificate-warning"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('labels every cell for the phone layout', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'entra').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Proveedor', 'Tipo', 'Estado', 'Acciones']);
    wrapper.unmount();
  });

  it('teaches how to start when there are none', () => {
    const { wrapper } = make({ list: [] });
    expect(wrapper.text()).toContain(es.platform.providers.empty.title);
    wrapper.unmount();
  });
});

describe('disabling, enabling and deleting', () => {
  it('says that disabling closes the sessions opened through the provider before it does', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'entra'), 'toggle');
    const dialog = dialogOf(wrapper, '¿Deshabilitar Entra ID?');
    expect(dialog.get('[data-part="toggle-text"]').text()).toBe(es.platform.providers.disableText);
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'provider.enabled', providerId: 'p-oidc', enabled: false });
    wrapper.unmount();
  });

  it('says in words why the last way in of an administrator cannot be disabled, and stays open', async () => {
    const { wrapper } = make({ submit: () => Promise.resolve({ ok: false, code: 'LAST_ADMIN_SIGN_IN_PROVIDER' }) });
    await act(row(wrapper, 'entra'), 'toggle');
    const dialog = dialogOf(wrapper, '¿Deshabilitar Entra ID?');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.LAST_ADMIN_SIGN_IN_PROVIDER);
    expect(dialog.attributes('open')).toBeDefined();
    wrapper.unmount();
  });

  it('enables a disabled provider', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'gmail'), 'toggle');
    await submitForm(dialogOf(wrapper, '¿Habilitar Gmail?'));
    expect(submit).toHaveBeenCalledWith({ kind: 'provider.enabled', providerId: 'p-off', enabled: true });
    wrapper.unmount();
  });

  it('deletes after saying the sessions close and the identifier stays reserved', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'entra'), 'remove');
    const dialog = dialogOf(wrapper, '¿Borrar Entra ID?');
    expect(dialog.get('[data-part="remove-text"]').text()).toContain('entra');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'provider.remove', providerId: 'p-oidc' });
    wrapper.unmount();
  });
});

describe('creating and editing', () => {
  it('creates an OIDC provider with the panel’s return address filled in', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="create"]').trigger('click');
    const dialog = dialogOf(wrapper, es.platform.providers.form.createTitle);
    expect((field(dialog, 'redirectUris').element as HTMLTextAreaElement).value).toBe('https://desk.example.com/auth/oidc/callback');
    await field(dialog, 'displayName').setValue('Keycloak');
    await field(dialog, 'slug').setValue('keycloak');
    await field(dialog, 'issuer').setValue('https://sso.example.com/realms/acme');
    await field(dialog, 'clientId').setValue('tasuke');
    await field(dialog, 'clientSecret').setValue('s3cret');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({
      kind: 'provider.create',
      request: { kind: 'OIDC', slug: 'keycloak', displayName: 'Keycloak', issuer: 'https://sso.example.com/realms/acme', clientId: 'tasuke', clientAuthMethod: 'client_secret_basic', clientSecret: 's3cret', redirectUris: ['https://desk.example.com/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] } },
    });
    wrapper.unmount();
  });

  it('shows only the fields of the kind: personal Google accounts have no issuer, domains or JIT', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="create"]').trigger('click');
    const dialog = dialogOf(wrapper, es.platform.providers.form.createTitle);
    await field(dialog, 'kind').setValue('GOOGLE');
    expect(dialog.find('[data-part="issuer"]').exists()).toBe(false);
    expect(dialog.find('[data-part="allowedDomains"]').exists()).toBe(false);
    expect(dialog.find('[data-part="jit"]').exists()).toBe(false);
    expect(dialog.findAll('[data-part="clientAuthMethod"] option').map((o) => o.attributes('value'))).not.toContain('private_key_jwt');
    await field(dialog, 'kind').setValue('BRIDGE');
    expect(dialog.find('[data-part="clientId"]').exists()).toBe(false);
    expect(dialog.find('[data-part="ssoUrl"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('points at the field the API would refuse for its shape and sends nothing', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="create"]').trigger('click');
    const dialog = dialogOf(wrapper, es.platform.providers.form.createTitle);
    await field(dialog, 'displayName').setValue('Keycloak');
    await field(dialog, 'slug').setValue('Key Cloak');
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.providers.form.invalid.slug);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('edits without showing the stored secret: an empty field keeps it, and the issuer is shown, not editable', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'entra'), 'edit');
    const dialog = dialogOf(wrapper, 'Editar Entra ID');
    expect(dialog.find('[data-part="issuer"]').exists()).toBe(false);
    expect(dialog.get('[data-part="issuer-fixed"]').text()).toContain('https://login.example.com/v2.0');
    expect((field(dialog, 'clientSecret').element as HTMLInputElement).value).toBe('');
    expect(field(dialog, 'clientSecret').attributes('type')).toBe('password');
    await field(dialog, 'displayName').setValue('Entra');
    await submitForm(dialog);
    const sent = submit.mock.calls[0]?.[0] as Extract<ConfigAction, { kind: 'provider.update' }>;
    expect(sent).toMatchObject({ kind: 'provider.update', providerId: 'p-oidc', request: { displayName: 'Entra', clientId: 'tasuke' } });
    expect('clientSecret' in sent.request).toBe(false);
    expect(sent.request.issuer).toBe('https://login.example.com/v2.0'); // as it is: the API refuses another one
    wrapper.unmount();
  });

  it('asks for a secret, at its field, when an edit moves from private_key_jwt to a secret method', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'okta'), 'edit');
    const dialog = dialogOf(wrapper, 'Editar Okta');
    await field(dialog, 'clientAuthMethod').setValue('client_secret_post');
    await submitForm(dialog);
    expect(dialog.get('[data-part="clientSecret"]').text()).toContain(es.platform.providers.form.invalid.clientSecret);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('replaces the secret when a new one is typed on an edit', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'entra'), 'edit');
    const dialog = dialogOf(wrapper, 'Editar Entra ID');
    await field(dialog, 'clientSecret').setValue('n3w');
    await submitForm(dialog);
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ request: { clientSecret: 'n3w' } });
    wrapper.unmount();
  });

  it('says why the API refused the provider (the installation has no master key)', async () => {
    const { wrapper } = make({ submit: () => Promise.resolve({ ok: false, code: 'SECRET_SEALING_NOT_CONFIGURED' }) });
    await act(row(wrapper, 'entra'), 'edit');
    const dialog = dialogOf(wrapper, 'Editar Entra ID');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.SECRET_SEALING_NOT_CONFIGURED);
    wrapper.unmount();
  });
});

describe('the client keys of private_key_jwt', () => {
  it('are offered only for a provider that signs with them', async () => {
    const { wrapper } = make();
    expect(await menuItems(row(wrapper, 'okta'))).toContain('keys');
    expect(await menuItems(row(wrapper, 'entra'))).not.toContain('keys');
    wrapper.unmount();
  });

  const openKeys = async (wrapper: W) => {
    await act(row(wrapper, 'okta'), 'keys');
    return dialogOf(wrapper, 'Claves de cliente de Okta');
  };

  it('name the public key set at the URL the API gives, list each key with its certificate, and rotate', async () => {
    const { wrapper, submit } = make();
    const dialog = await openKeys(wrapper);
    expect((dialog.get('[data-part="key-set-url"]').element as HTMLInputElement).value).toBe('https://api.example.com/v1/auth/oidc/default/okta/jwks');
    const key = dialog.get('[data-part="key"][data-kid="k-old"]');
    expect(key.get('[data-part="certificate-warning"]').text()).toBe(es.platform.providers.keys.certificate.expiring);
    expect(key.get('[data-part="download-certificate"]').attributes('href')).toBe('/api/identity-providers/p-key/client-keys/k-old/certificate');
    expect(key.get('[data-part="download-certificate"]').attributes('download')).toBe('okta-k-old.pem');
    await dialog.get('[data-part="rotate"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'provider.rotateKey', providerId: 'p-key' });
    wrapper.unmount();
  });

  it('say why there is no key set URL when the API does not know its public address', async () => {
    const { wrapper } = make({ list: providers.map((p) => (p.id === 'p-key' ? { ...p, keySetUrl: undefined } : p)) });
    const dialog = await openKeys(wrapper);
    expect(dialog.find('[data-part="key-set-url"]').exists()).toBe(false);
    expect(dialog.get('[data-part="key-set-url-missing"]').text()).toBe(es.platform.providers.keys.keySetUrlMissing);
    wrapper.unmount();
  });

  it('say which key signs now, from when a new one will sign, and which no longer does', async () => {
    const pending = { kid: 'k-new', createdAt: at(0), certificateExpiresAt: at(730), signing: false, signsFrom: new Date(NOW + 600_000).toISOString() };
    const { wrapper } = make({ list: providers.map((p) => (p.id === 'p-key' ? { ...p, clientKeys: [...(p.clientKeys ?? []), pending] } : p)) });
    const dialog = await openKeys(wrapper);
    expect(dialog.get('[data-kid="k-old"] [data-part="signing"]').text()).toBe(es.platform.providers.keys.signing);
    expect(dialog.get('[data-kid="k-new"] [data-part="signing"]').text()).toContain(es.platform.providers.keys.signsFrom.split('{')[0] ?? '');
    expect(dialog.get('[data-kid="k-retired"] [data-part="signing"]').text()).toBe(es.platform.providers.keys.notSigning);
    wrapper.unmount();
  });

  it('offer no removal of the key that signs: the API would refuse it', async () => {
    const { wrapper } = make();
    const dialog = await openKeys(wrapper);
    expect(dialog.find('[data-kid="k-old"] [data-part="remove-key"]').exists()).toBe(false);
    expect(dialog.find('[data-kid="k-retired"] [data-part="remove-key"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('ask before removing a key, and remove it only once confirmed', async () => {
    const { wrapper, submit } = make();
    const dialog = await openKeys(wrapper);
    await dialog.get('[data-kid="k-retired"] [data-part="remove-key"]').trigger('click');
    expect(dialog.get('[data-kid="k-retired"] [data-part="remove-confirm-text"]').text()).toBe(es.platform.providers.keys.removeConfirm);
    await dialog.get('[data-kid="k-retired"] [data-part="remove-cancel"]').trigger('click');
    expect(dialog.find('[data-kid="k-retired"] [data-part="remove-confirm-text"]').exists()).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('[data-kid="k-retired"] [data-part="remove-key"]').trigger('click');
    await dialog.get('[data-kid="k-retired"] [data-part="remove-confirm"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'provider.removeKey', providerId: 'p-key', kid: 'k-retired' });
    wrapper.unmount();
  });

  it('say in words why the API refused to remove a key', async () => {
    const { wrapper } = make({ submit: () => Promise.resolve({ ok: false, code: 'CLIENT_KEY_IN_USE' }) });
    const dialog = await openKeys(wrapper);
    await dialog.get('[data-kid="k-retired"] [data-part="remove-key"]').trigger('click');
    await dialog.get('[data-kid="k-retired"] [data-part="remove-confirm"]').trigger('click');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.CLIENT_KEY_IN_USE);
    wrapper.unmount();
  });
});
