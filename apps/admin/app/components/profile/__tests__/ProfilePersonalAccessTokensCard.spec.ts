// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PersonalAccessToken } from '@tasuke/sdk';
import { setDisplayTimeZone } from '../../../utils/format';
import type { CreatedPersonalAccessToken, NewPersonalAccessToken } from '../../../utils/personal-access-tokens';
import ProfilePersonalAccessTokensCard from '../ProfilePersonalAccessTokensCard.vue';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
const FAR = '2099-01-01T00:00:00.000Z';
const ci: PersonalAccessToken = { id: 't1', name: 'ci', prefix: 'abcd1234abcd1234', createdAt: '2026-11-07T13:05:00.000Z', expiresAt: FAR, lastUsedAt: '2026-11-08T09:30:00.000Z', revokedAt: null };
const forever: PersonalAccessToken = { id: 't2', name: 'script', prefix: '1111222233334444', createdAt: '2026-11-08T10:00:00.000Z', expiresAt: null, lastUsedAt: null, revokedAt: null };
const old: PersonalAccessToken = { id: 't3', name: 'old', prefix: '9999888877776666', createdAt: '2026-10-01T10:00:00.000Z', expiresAt: null, lastUsedAt: null, revokedAt: '2026-10-05T12:00:00.000Z' };
const SECRET = 'tsp_abcd1234abcd1234_s3cr3tvalue';
const made = (): CreatedPersonalAccessToken => ({ ok: true, id: 't9', token: SECRET, prefix: 'abcd1234abcd1234', expiresAt: null });

const card = (props: { tokens?: PersonalAccessToken[] | undefined; enabled?: boolean; failed?: boolean; createToken?: (input: NewPersonalAccessToken) => Promise<CreatedPersonalAccessToken>; revoke?: (token: PersonalAccessToken) => Promise<Outcome> } = {}) =>
  mount(ProfilePersonalAccessTokensCard, {
    attachTo: document.body,
    props: {
      tokens: 'tokens' in props ? props.tokens : [],
      enabled: props.enabled ?? true,
      failed: props.failed ?? false,
      createToken: props.createToken ?? (() => Promise.resolve(made())),
      revoke: props.revoke ?? (() => Promise.resolve({ ok: true } as const)),
    },
  });
type W = ReturnType<typeof card>;
const dialogOf = (wrapper: W, text: string) => wrapper.findAll('dialog').find((d) => d.text().includes(text))!;
const submitForm = async (dialog: ReturnType<typeof dialogOf>) => {
  await dialog.get('form').trigger('submit');
  await flushPromises();
};

// ADR-0131 §4: «Tokens de acceso personal» in «Mi perfil».
describe('the «Tokens de acceso personal» card', () => {
  // The copy test replaces the browser's clipboard; it is put back after each one, so no other test sees the stub.
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  afterEach(() => {
    if (clipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard');
    else Object.defineProperty(navigator, 'clipboard', clipboard);
    setDisplayTimeZone(null);
    document.body.innerHTML = '';
  });

  it('lists each token with its name, prefix, creation, expiry, last use and revocation, in the agent’s time zone', () => {
    setDisplayTimeZone('America/Santiago');
    const wrapper = card({ tokens: [ci, forever, old] });
    expect(wrapper.get('h2').text()).toBe('Tokens de acceso personal');
    const rows = wrapper.findAll('[data-part="token"]');
    expect(rows.map((row) => row.get('[data-part="token-name"]').text())).toEqual(['ci', 'script', 'old']);
    expect(rows[0]?.get('[data-part="token-prefix"]').text()).toBe('Prefijo abcd1234abcd1234');
    expect(rows[0]?.get('[data-part="token-created"]').text()).toBe('Creado: 7 nov 2026, 10:05');
    expect(rows[0]?.get('[data-part="token-expiry"]').text()).toContain('Vence: 31 dic 2098');
    expect(rows[0]?.get('[data-part="token-last-used"]').text()).toBe('Último uso: 8 nov 2026, 06:30');
    expect(rows[1]?.get('[data-part="token-expiry"]').text()).toBe('Sin vencimiento');
    expect(rows[1]?.get('[data-part="token-last-used"]').text()).toBe('Último uso: Nunca');
    expect(rows[2]?.get('[data-part="token-revoked"]').text()).toBe('Revocado: 5 oct 2026, 09:00');
    expect(wrapper.text()).not.toContain('tsp_');
  });

  it('says the help line: the token acts with the agent’s own permissions, never as administrator, and goes in «Authorization: Bearer»', () => {
    const text = card().get('[data-part="token-help"]').text();
    expect(text).toContain('con tus permisos en todos tus productos');
    expect(text).toContain('nunca con la administración de la organización');
    expect(text).toContain('Authorization: Bearer');
  });

  it('offers no creation while the organization has the tokens off, explains why, and still lists and revokes the existing ones', async () => {
    const revoke = vi.fn<(token: PersonalAccessToken) => Promise<Outcome>>(() => Promise.resolve({ ok: true } as const));
    const wrapper = card({ enabled: false, tokens: [ci], revoke });
    expect(wrapper.find('[data-part="create-token"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="tokens-disabled"]').text()).toContain('Tu organización no activó los tokens de acceso personal');
    expect(wrapper.get('[data-part="tokens-disabled"]').text()).toContain('administrador');
    expect(wrapper.findAll('[data-part="token"]')).toHaveLength(1);
    await wrapper.get('[data-part="revoke-token"]').trigger('click');
    await submitForm(dialogOf(wrapper, 'Revocar token'));
    expect(revoke).toHaveBeenCalledWith(ci);
  });

  it('says there are no tokens yet, and that the list could not be read, with a retry', async () => {
    expect(card({ tokens: [] }).get('[data-part="tokens-empty"]').text()).toContain('Aún no tienes tokens');
    const wrapper = card({ tokens: undefined, failed: true });
    expect(wrapper.get('[data-part="tokens-failed"]').text()).toContain('No se pudo cargar');
    await wrapper.get('[data-part="tokens-retry"]').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('creates a token with a name and 90 days by default', async () => {
    const createToken = vi.fn<(input: NewPersonalAccessToken) => Promise<CreatedPersonalAccessToken>>(() => Promise.resolve(made()));
    const wrapper = card({ createToken });
    await wrapper.get('[data-part="create-token"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Nuevo token de acceso personal');
    expect(dialog.get('select').element.value).toBe('90');
    expect(dialog.findAll('option').map((o) => o.text())).toEqual(['30 días', '90 días', '365 días', 'Sin vencimiento']);
    await dialog.get('input').setValue('  ci  ');
    await submitForm(dialog);
    expect(createToken).toHaveBeenCalledWith({ name: 'ci', expiresInDays: 90 });
    expect(wrapper.emitted('created')?.[0]).toEqual(['ci']);
  });

  it('asks for a name of 1 to 100 characters before it asks the API', async () => {
    const createToken = vi.fn<(input: NewPersonalAccessToken) => Promise<CreatedPersonalAccessToken>>(() => Promise.resolve(made()));
    const wrapper = card({ createToken });
    await wrapper.get('[data-part="create-token"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Nuevo token de acceso personal');
    await submitForm(dialog);
    expect(dialog.text()).toContain('Escribe un nombre.');
    await dialog.get('input').setValue('x'.repeat(101));
    await submitForm(dialog);
    expect(dialog.text()).toContain('hasta 100 caracteres');
    expect(createToken).not.toHaveBeenCalled();
  });

  it('warns that a token with no expiry is valid until someone revokes it, and sends no lifetime', async () => {
    const createToken = vi.fn<(input: NewPersonalAccessToken) => Promise<CreatedPersonalAccessToken>>(() => Promise.resolve(made()));
    const wrapper = card({ createToken });
    await wrapper.get('[data-part="create-token"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Nuevo token de acceso personal');
    expect(dialog.find('[data-part="never-warning"]').exists()).toBe(false);
    await dialog.get('select').setValue('never');
    expect(dialog.get('[data-part="never-warning"]').text()).toContain('vale hasta que alguien lo revoque');
    await dialog.get('input').setValue('forever');
    await submitForm(dialog);
    expect(createToken).toHaveBeenCalledWith({ name: 'forever', expiresInDays: null });
  });

  it('shows the token once, with a copy button and the warning that it will not be shown again, and keeps it nowhere afterwards', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const wrapper = card();
    await wrapper.get('[data-part="create-token"]').trigger('click');
    const form = dialogOf(wrapper, 'Nuevo token de acceso personal');
    await form.get('input').setValue('ci');
    await submitForm(form);
    const secret = dialogOf(wrapper, 'Copia el token ahora');
    expect(secret.get('[data-part="warning"]').text()).toContain('única vez que se muestra');
    expect((secret.get('input').element as HTMLInputElement).value).toBe(SECRET);
    await secret.get('[data-part="copy"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(SECRET);
    await secret.get('[data-part="done"]').trigger('click');
    await flushPromises();
    expect(wrapper.html()).not.toContain(SECRET);
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('does not let a key press lose a token that was not copied', async () => {
    const wrapper = card();
    await wrapper.get('[data-part="create-token"]').trigger('click');
    const form = dialogOf(wrapper, 'Nuevo token de acceso personal');
    await form.get('input').setValue('ci');
    await submitForm(form);
    const secret = dialogOf(wrapper, 'Copia el token ahora');
    await secret.trigger('cancel');
    await flushPromises();
    expect(dialogOf(wrapper, 'Copia el token ahora').get('[data-part="not-copied"]').text()).toContain('Aún no lo copiaste');
  });

  it.each([
    ['the organization turned them off meanwhile', 'PERSONAL_ACCESS_TOKENS_DISABLED', 'no activó los tokens de acceso personal'],
    ['the agent already holds ten', 'PERSONAL_ACCESS_TOKEN_LIMIT_REACHED', 'Ya tienes 10 tokens activos'],
  ])('says in its own words that %s, and keeps the dialog open with what was typed', async (_label, code, words) => {
    const wrapper = card({ createToken: () => Promise.resolve({ ok: false, code, fields: [] }) });
    await wrapper.get('[data-part="create-token"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Nuevo token de acceso personal');
    await dialog.get('input').setValue('ci');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toContain(words);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('ci');
    expect(wrapper.emitted('created')).toBeUndefined();
  });

  it('puts a 422 on the field it points at', async () => {
    const wrapper = card({ createToken: () => Promise.resolve({ ok: false, code: 'VALIDATION_FAILED', fields: [{ pointer: '/name' }] }) });
    await wrapper.get('[data-part="create-token"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Nuevo token de acceso personal');
    await dialog.get('input').setValue('ci');
    await submitForm(dialog);
    expect(dialog.text()).toContain('El nombre no es válido');
  });

  it('revokes only after the confirmation, naming the token, and closes the dialog once it is done', async () => {
    const revoke = vi.fn<(token: PersonalAccessToken) => Promise<Outcome>>(() => Promise.resolve({ ok: true } as const));
    const wrapper = card({ tokens: [ci], revoke });
    await wrapper.get('[data-part="revoke-token"]').trigger('click');
    await flushPromises();
    expect(revoke).not.toHaveBeenCalled();
    const dialog = dialogOf(wrapper, '¿Revocar el token ci?');
    expect(dialog.text()).toContain('Deja de funcionar en la siguiente llamada');
    await submitForm(dialog);
    expect(revoke).toHaveBeenCalledWith(ci);
    expect(wrapper.findAll('dialog[open]')).toHaveLength(0);
  });

  it('keeps the dialog open and says so when the revocation is refused, so it can be tried again', async () => {
    const wrapper = card({ tokens: [ci], revoke: () => Promise.resolve({ ok: false, code: 'UNKNOWN' }) });
    await wrapper.get('[data-part="revoke-token"]').trigger('click');
    await submitForm(dialogOf(wrapper, '¿Revocar el token ci?'));
    expect(wrapper.get('[data-part="revoke-refused"]').text()).toContain('No se pudo revocar');
  });

  it('offers no revocation for a token that is already revoked', () => {
    const wrapper = card({ tokens: [old] });
    expect(wrapper.find('[data-part="revoke-token"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="token-state"]').text()).toBe('Revocado');
  });
});
