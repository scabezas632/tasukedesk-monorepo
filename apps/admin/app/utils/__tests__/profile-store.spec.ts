import { describe, expect, it, vi } from 'vitest';
import type { AgentPreferences, AgentProfile } from '@tasuke/sdk';
import { preferenceWrites } from '../preference-writes';
import { profileStore } from '../profile-store';

const preferences: AgentPreferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} };
const profile = (): AgentProfile => ({ id: 'a1', displayName: 'Ana', displayNameProvider: null, email: null, avatar: null, identities: [], preferences });
const refusal = (status: number, code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(code), { statusCode: status, data: { data: { code, ...extra } } });

function make(api: (url: string, options?: { method?: string; body?: unknown }) => Promise<unknown>, initial: AgentProfile = profile()) {
  const changed = vi.fn();
  const writes = preferenceWrites({ initial: preferences, send: (change) => api('/api/me/preferences', { method: 'PATCH', body: change }) as Promise<AgentPreferences> });
  const store = profileStore({ api: api as never, initial, writes, changed });
  return { store, changed };
}

describe('saving a preference at once (no save button)', () => {
  it('shows the new value straight away, sends only that key, keeps what the API answers and says it was saved', async () => {
    const api = vi.fn(() => Promise.resolve(({ ...preferences, theme: 'dark' })));
    const { store, changed } = make(api);
    const saving = store.savePreference('preferences', 'theme', 'dark', 'Tema: Oscuro');
    expect(store.profile.value.preferences.theme).toBe('dark');
    await saving;
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { theme: 'dark' } });
    expect(store.status.value.preferences).toBe('Tema: Oscuro');
    expect(store.errors.value.theme).toBeUndefined();
    expect(changed).not.toHaveBeenCalled(); // the preferences are the panel's own: nothing has to read GET /v1/me again
  });

  it('puts the value back and keeps the refusal under its field, with a retry that sends it again', async () => {
    let fail = true;
    const api = vi.fn(() => (fail ? Promise.reject(refusal(422, 'INVALID_AGENT_PREFERENCES', { field: 'timeZone', reason: 'UNKNOWN_VALUE' })) : Promise.resolve({ ...preferences, timeZone: 'America/Santiago' })));
    const { store } = make(api);
    await store.savePreference('preferences', 'timeZone', 'America/Santiago', 'Zona horaria: America/Santiago');
    expect(store.profile.value.preferences.timeZone).toBeNull();
    expect(store.errors.value.timeZone).toBe('INVALID_AGENT_PREFERENCES');
    expect(store.status.value.preferences).toBeUndefined();
    fail = false;
    await store.retry('timeZone');
    expect(store.profile.value.preferences.timeZone).toBe('America/Santiago');
    expect(store.errors.value.timeZone).toBeUndefined();
  });

  it('keeps overlapping saves apart: a refusal puts back only its own value, never another saved meanwhile', async () => {
    let refuseTheme: () => void = () => undefined;
    let answerLocale: () => void = () => undefined;
    const api = vi.fn(
      (_url: string, options?: { body?: unknown }) =>
        new Promise((resolve, reject) => {
          if ('theme' in (options?.body as object)) refuseTheme = () => reject(refusal(503, 'API_UNREACHABLE'));
          else answerLocale = () => resolve({ ...preferences, locale: 'en' });
        }),
    );
    const { store } = make(api);
    const theme = store.savePreference('preferences', 'theme', 'dark', 'Tema: Oscuro');
    const locale = store.savePreference('preferences', 'locale', 'en', 'Idioma: English');
    answerLocale();
    await locale;
    refuseTheme();
    await theme;
    expect(store.profile.value.preferences).toMatchObject({ theme: 'system', locale: 'en' });
    expect(store.errors.value.theme).toBe('API_UNREACHABLE');
    expect(store.status.value.preferences).toBe('Idioma: English');
  });

  it('saves one kind of notice on PANEL and keeps the others', async () => {
    const api = vi.fn((_url: string, options?: { body?: unknown }) => Promise.resolve({ ...preferences, notifications: (options?.body as { notifications: AgentPreferences['notifications'] }).notifications }));
    const { store } = make(api);
    await store.saveNotification('CUSTOMER_MESSAGE', false, 'El cliente escribió: sin sonido ni aviso');
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { notifications: { CUSTOMER_MESSAGE: { PANEL: false } } } });
    expect(store.profile.value.preferences.notifications).toEqual({ CUSTOMER_MESSAGE: { PANEL: false } });
    expect(store.status.value.notifications).toBe('El cliente escribió: sin sonido ni aviso');
  });

  it('puts a notice choice back when it is refused', async () => {
    const api = vi.fn(() => Promise.reject(refusal(503, 'API_UNREACHABLE')));
    const { store } = make(api);
    await store.saveNotification('CUSTOMER_MESSAGE', false, 'x');
    expect(store.profile.value.preferences.notifications).toEqual({});
    expect(store.errors.value['notifications.CUSTOMER_MESSAGE']).toBe('API_UNREACHABLE');
  });
});

describe('the avatar', () => {
  const avatar = { version: 2, url64: '', url256: '' };

  it('uploads the cropped image as the multipart part `file` and shows the new one', async () => {
    const api = vi.fn(() => Promise.resolve(avatar));
    const { store, changed } = make(api);
    const outcome = await store.upload(new Blob(['x'], { type: 'image/webp' }));
    expect(outcome).toEqual({ ok: true });
    const [url, options] = api.mock.calls[0] as unknown as [string, { method: string; body: FormData }];
    expect(url).toBe('/api/me/avatar');
    expect(options.method).toBe('PUT');
    expect(options.body.get('file')).toBeInstanceOf(Blob);
    expect(store.profile.value.avatar).toEqual(avatar);
    expect(changed).toHaveBeenCalled();
  });

  it('answers the code of a refused upload and keeps the image as it was', async () => {
    const { store } = make(vi.fn(() => Promise.reject(refusal(415, 'UNSUPPORTED_AVATAR_TYPE'))));
    expect(await store.upload(new Blob(['x']))).toEqual({ ok: false, code: 'UNSUPPORTED_AVATAR_TYPE' });
    expect(store.profile.value.avatar).toBeNull();
  });

  it('takes the provider photo, and says when there is none to take', async () => {
    const taken = make(vi.fn(() => Promise.resolve(avatar)));
    expect(await taken.store.fromProvider()).toEqual({ ok: true });
    expect(taken.store.profile.value.avatar).toEqual(avatar);
    const none = make(vi.fn(() => Promise.reject(refusal(422, 'PROVIDER_PICTURE_UNAVAILABLE'))));
    expect(await none.store.fromProvider()).toEqual({ ok: false, code: 'PROVIDER_PICTURE_UNAVAILABLE' });
  });

  it('removes it, back to the initials', async () => {
    const api = vi.fn(() => Promise.resolve(null));
    const { store } = make(api, { ...profile(), avatar });
    expect(await store.removeAvatar()).toEqual({ ok: true });
    expect(api).toHaveBeenCalledWith('/api/me/avatar', { method: 'DELETE' });
    expect(store.profile.value.avatar).toBeNull();
  });
});

describe('the linked identities', () => {
  it('unlinks one and takes it off the list; a refusal keeps it with its code', async () => {
    const api = vi.fn(() => Promise.resolve(null));
    const { store } = make(api, { ...profile(), identities: [{ provider: 'okta', providerDisplayName: 'Okta', kind: 'OIDC', accountManagementUrl: null, current: false }, { provider: 'ws', providerDisplayName: 'WS', kind: 'GOOGLE_WORKSPACE', accountManagementUrl: null, current: true }] });
    expect(await store.unlink('okta')).toEqual({ ok: true });
    expect(api).toHaveBeenCalledWith('/api/me/identities/okta', { method: 'DELETE' });
    expect(store.profile.value.identities.map((identity) => identity.provider)).toEqual(['ws']);
    const refused = make(vi.fn(() => Promise.reject(refusal(409, 'CURRENT_SESSION_UNKNOWN'))));
    expect(await refused.store.unlink('okta')).toEqual({ ok: false, code: 'CURRENT_SESSION_UNKNOWN' });
  });

  it('starts a link and answers where to send the browser', async () => {
    const api = vi.fn(() => Promise.resolve(({ authorizationUrl: 'https://idp.example/authorize?state=s' })));
    const { store } = make(api);
    expect(await store.startLink('okta')).toEqual({ ok: true, authorizationUrl: 'https://idp.example/authorize?state=s' });
    expect(api).toHaveBeenCalledWith('/api/me/identities/link', { method: 'POST', body: { provider: 'okta' } });
  });
});

describe('the Slack channel of a notice kind', () => {
  it('saves it through the same path, on SLACK, and keeps PANEL as it was', async () => {
    const api = vi.fn((_url: string, options?: { body?: unknown }) => Promise.resolve({ ...preferences, notifications: (options?.body as { notifications: AgentPreferences['notifications'] }).notifications }));
    const { store } = make(api);
    await store.saveNotification('SUBSCRIPTION_TICKET', true, 'Tickets de lo que sigo por Slack: activado', 'SLACK');
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { notifications: { SUBSCRIPTION_TICKET: { SLACK: true } } } });
    expect(store.profile.value.preferences.notifications).toEqual({ SUBSCRIPTION_TICKET: { SLACK: true } });
    expect(store.status.value.notifications).toBe('Tickets de lo que sigo por Slack: activado');
  });

  it('puts it back when it is refused', async () => {
    const { store } = make(vi.fn(() => Promise.reject(refusal(503, 'API_UNREACHABLE'))));
    await store.saveNotification('SUBSCRIPTION_TICKET', true, 'x', 'SLACK');
    expect(store.profile.value.preferences.notifications).toEqual({});
    expect(store.errors.value['notifications.SUBSCRIPTION_TICKET']).toBe('API_UNREACHABLE');
  });
});
