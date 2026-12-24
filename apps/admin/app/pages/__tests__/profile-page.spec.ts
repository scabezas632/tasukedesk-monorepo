// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { forgetAgentPreferences } from '../../composables/useAgentPreferences';
import ProfilePage from '../profile.vue';

/** «Mi perfil» outside Nuxt (ADR-0102 §1): what it asks of the BFF, what it says, and how every change saves at once. */
const AGENT = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const preferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} };
const profile = (over: Record<string, unknown> = {}) => ({
  id: AGENT,
  displayName: 'Ana Rivas',
  displayNameProvider: 'workspace',
  email: 'ana@example.com',
  avatar: null,
  identities: [
    { provider: 'workspace', providerDisplayName: 'Google Workspace', kind: 'GOOGLE_WORKSPACE', accountManagementUrl: 'https://myaccount.google.com', current: true },
    { provider: 'okta', providerDisplayName: 'Okta', kind: 'OIDC', accountManagementUrl: null, current: false },
  ],
  preferences,
  ...over,
});
const GRANT = { id: '019a0000-0000-7000-8000-0000000000c1', client: 'claude', clientName: 'Claude', connectedAt: '2026-11-07T13:05:00.000Z', lastActiveAt: null };
const TOKEN = { id: '3b9f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77', name: 'ci', prefix: 'abcd1234abcd1234', createdAt: '2026-11-07T13:05:00.000Z', expiresAt: null, lastUsedAt: null, revokedAt: null as string | null };
const SUBSCRIPTION = { target: 'COMPANY', targetId: '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09', name: 'Acme Ltda.', companyName: null, createdAt: '2026-12-03T10:00:00.000Z' };
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

let roles: Record<string, unknown>;
let api: ReturnType<typeof vi.fn<(url: string, options?: { method?: string; body?: unknown }) => Promise<unknown>>>;
let answers: Record<string, (options?: { method?: string; body?: unknown }) => Promise<unknown>>;
let query: Record<string, unknown>;
let replace: ReturnType<typeof vi.fn>;
let meRefresh: ReturnType<typeof vi.fn>;

beforeEach(() => {
  forgetAgentPreferences();
  query = {};
  replace = vi.fn(() => Promise.resolve());
  meRefresh = vi.fn(() => Promise.resolve());
  answers = {
    'GET /api/me/profile': () => Promise.resolve(profile()),
    'GET /api/me/mcp-grants': () => Promise.resolve({ items: [] }),
    'GET /api/me/personal-access-tokens': () => Promise.resolve({ enabled: true, items: [], nextCursor: null }),
    'GET /api/me/subscriptions': () => Promise.resolve({ items: [] }),
    'GET /api/me/slack-direct-messages': () => Promise.resolve({ status: 'AVAILABLE' }),
    'GET /api/auth/providers': () => Promise.resolve([{ name: 'workspace', label: 'Google Workspace' }, { name: 'okta', label: 'Okta' }, { name: 'entra', label: 'Entra ID' }]),
  };
  api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const answer = answers[`${options?.method ?? 'GET'} ${url}`];
    return answer === undefined ? Promise.reject(new Error(`unexpected ${options?.method ?? 'GET'} ${url}`)) : answer(options);
  });
  const fetched = (handler: () => Promise<unknown>, fallback?: () => unknown) => {
    const data = ref<unknown>(fallback?.() ?? null);
    const error = ref<unknown>();
    const refresh = async (): Promise<void> => {
      try {
        data.value = await handler();
        error.value = undefined;
      } catch (failure) {
        error.value = failure;
      }
    };
    void refresh();
    return { data, error, refresh, status: ref('success') };
  };
  roles = { memberships: [{ productId: 'p1', role: 'AGENT' }] };
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => ({ query }),
    useRouter: () => ({ replace }),
    useWorkspace: () => ({ me: { status: ref('success'), refresh: meRefresh }, agent: ref({ kind: 'AGENT', id: 'a1', displayName: 'Ana Rivas', platformAdmin: false, ...roles, preferences }) }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>) => fetched(handler),
    useFetch: (url: string, options: { default?: () => unknown }) => fetched(() => api(url), options.default),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = async () => {
  const wrapper = mount(ProfilePage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
  await flushPromises();
  return wrapper;
};

describe('the profile page', () => {
  it('shows the seven cards in order, «Mis suscripciones» right before «Notificaciones», under «Tu cuenta» and «Mi perfil»', async () => {
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="context"]').text()).toBe('Tu cuenta');
    expect(wrapper.get('h1').text()).toBe('Mi perfil');
    expect(wrapper.findAll('section.profile-card').map((card) => card.attributes('data-part'))).toEqual(['identity', 'access', 'connected-ais', 'personal-access-tokens', 'preferences', 'subscriptions', 'notifications']);
  });

  // ADR-0170 §9: who only has Dojo has no inbox to lay out, no SLA, nothing followed and no ticket to be told about.
  it('leaves out what is about tickets for who only has Dojo', async () => {
    roles = { memberships: [], knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] };
    const wrapper = await mountPage();
    expect(wrapper.findAll('section.profile-card').map((card) => card.attributes('data-part'))).toEqual(['identity', 'access', 'connected-ais', 'personal-access-tokens', 'preferences']);
    const preferences = wrapper.get('section[data-part="preferences"]');
    for (const part of ['theme', 'locale', 'time-zone']) expect(preferences.find(`[data-part="${part}"]`).exists()).toBe(true);
    for (const part of ['density', 'layout', 'initial-view', 'sla-time-format']) expect(preferences.find(`[data-part="${part}"]`).exists()).toBe(false);
    expect(preferences.text()).not.toContain('SLA');
  });

  it('shows the name read-only with the provider that manages it, and the e-mail read-only', async () => {
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="display-name"]').text()).toBe('Ana Rivas');
    expect(wrapper.get('[data-part="name-source"]').text()).toContain('Lo administra Google Workspace.');
    expect(wrapper.get('[data-part="name-source"] a').attributes('href')).toBe('https://myaccount.google.com');
    expect(wrapper.get('[data-part="email"]').text()).toBe('ana@example.com');
    expect(wrapper.find('input[type="text"], input[type="email"]').exists()).toBe(false);
  });

  it('shows the initials with no image, named for the agent, and offers the photo of the trusted provider', async () => {
    const wrapper = await mountPage();
    const avatar = wrapper.get('[data-part="profile-avatar"]');
    expect(avatar.attributes('data-initials')).toBe('AR');
    expect(wrapper.get('[data-part="provider-avatar"]').text()).toBe('Usar mi foto de Google Workspace');
    expect(wrapper.find('[data-part="remove-avatar"]').exists()).toBe(false);
  });

  it('says a provider photo that cannot be had, and keeps the initials', async () => {
    answers['POST /api/me/avatar/from-provider'] = () => Promise.reject(refusal(422, 'PROVIDER_PICTURE_UNAVAILABLE'));
    const wrapper = await mountPage();
    await wrapper.get('[data-part="provider-avatar"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="avatar-refused"]').text()).toContain('no tiene una foto que podamos usar');
    expect(wrapper.get('[data-part="profile-avatar"]').attributes('data-initials')).toBe('AR');
  });

  it('takes the provider photo, shows it through the BFF and says so', async () => {
    answers['POST /api/me/avatar/from-provider'] = () => Promise.resolve({ version: 4, url64: '', url256: '' });
    const wrapper = await mountPage();
    await wrapper.get('[data-part="provider-avatar"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="profile-avatar"] img').attributes('src')).toBe(`/api/agents/${AGENT}/avatar?size=256&v=4`);
    expect(wrapper.get('[data-part="identity"] [data-part="saved"]').text()).toBe('Imagen tomada de Google Workspace. Guardado.');
    expect(meRefresh).toHaveBeenCalled();
  });

  it('never offers to unlink the current session’s identity, and says why', async () => {
    const wrapper = await mountPage();
    const [current, other] = wrapper.findAll('[data-part="identity"] li, li[data-part="identity"]');
    expect(current?.find('[data-part="unlink"]').exists()).toBe(false);
    expect(current?.get('[data-part="current"]').text()).toBe('Con esta cuenta entraste ahora. No se puede desvincular mientras la uses.');
    expect(current?.get('[data-part="manage"]').text()).toBe('Gestionar en Google Workspace');
    expect(other?.find('[data-part="unlink"]').exists()).toBe(true);
  });

  it('unlinks another identity after a confirmation, and says it was saved', async () => {
    answers['DELETE /api/me/identities/okta'] = () => Promise.resolve(null);
    const wrapper = await mountPage();
    await wrapper.get('li[data-provider="okta"] [data-part="unlink"]').trigger('click');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('li[data-provider="okta"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="access"] [data-part="saved"]').text()).toBe('Okta: desvinculada. Guardado.');
  });

  it('says an unlink the API refused because it cannot tell the session apart in the words of the current one', async () => {
    answers['DELETE /api/me/identities/okta'] = () => Promise.reject(refusal(409, 'CURRENT_SESSION_UNKNOWN'));
    const wrapper = await mountPage();
    await wrapper.get('li[data-provider="okta"] [data-part="unlink"]').trigger('click');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('li[data-provider="okta"] [data-part="current"]').text()).toContain('No se puede desvincular mientras la uses.');
    expect(wrapper.find('li[data-provider="okta"] [data-part="unlink"]').exists()).toBe(false);
  });

  it('shows «IAs conectadas» with the agent’s own grants, read from the BFF', async () => {
    answers['GET /api/me/mcp-grants'] = () => Promise.resolve({ items: [GRANT] });
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="connected-ais"] [data-part="connected-ai-name"]').text()).toBe('Claude');
  });

  it('revokes a connected AI after a confirmation, reads the list again and says it on the card’s status line', async () => {
    let items = [GRANT];
    answers['GET /api/me/mcp-grants'] = () => Promise.resolve({ items });
    answers[`DELETE /api/me/mcp-grants/${GRANT.id}`] = () => {
      items = [];
      return Promise.resolve(null);
    };
    const wrapper = await mountPage();
    await wrapper.get('[data-part="revoke-connected-ai"]').trigger('click');
    await wrapper.get('[data-part="connected-ais"] dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('[data-part="connected-ai"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="connected-ais"] [data-part="saved"]').text()).toBe('Claude: acceso revocado.');
  });

  it('shows «Tokens de acceso personal» with the agent’s own tokens, and no creation while the organization has them off', async () => {
    answers['GET /api/me/personal-access-tokens'] = () => Promise.resolve({ enabled: false, items: [TOKEN], nextCursor: null });
    const wrapper = await mountPage();
    const card = wrapper.get('[data-part="personal-access-tokens"]');
    expect(card.get('[data-part="token-name"]').text()).toBe('ci');
    expect(card.find('[data-part="create-token"]').exists()).toBe(false);
    expect(card.find('[data-part="tokens-disabled"]').exists()).toBe(true);
  });

  it('creates a token through the BFF, reads the list again and says it on the card’s status line, without keeping the token', async () => {
    const SECRET = 'tsp_abcd1234abcd1234_s3cr3t';
    let items: unknown[] = [];
    answers['GET /api/me/personal-access-tokens'] = () => Promise.resolve({ enabled: true, items, nextCursor: null });
    answers['POST /api/me/personal-access-tokens'] = () => {
      items = [TOKEN];
      return Promise.resolve({ id: TOKEN.id, token: SECRET, prefix: TOKEN.prefix, expiresAt: null });
    };
    const wrapper = await mountPage();
    await wrapper.get('[data-part="create-token"]').trigger('click');
    await wrapper.get('[data-part="token-name-input"] input, input[maxlength="100"]').setValue('ci');
    await wrapper.get('[data-part="personal-access-tokens"] dialog form').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/me/personal-access-tokens', { method: 'POST', body: { name: 'ci', expiresInDays: 90 } });
    expect(wrapper.get('[data-part="personal-access-tokens"] [data-part="token-name"]').text()).toBe('ci');
    expect(wrapper.get('[data-part="personal-access-tokens"] [data-part="saved"]').text()).toBe('Token «ci» creado.');
    expect(wrapper.html()).toContain(SECRET); // only in the dialog that shows it once
    await wrapper.get('[data-part="done"]').trigger('click');
    expect(wrapper.html()).not.toContain(SECRET);
  });

  it('revokes a token after a confirmation, reads the list again and says it on the card’s status line', async () => {
    let items = [TOKEN];
    answers['GET /api/me/personal-access-tokens'] = () => Promise.resolve({ enabled: true, items, nextCursor: null });
    answers[`POST /api/me/personal-access-tokens/${TOKEN.id}/revocation`] = () => {
      items = [{ ...TOKEN, revokedAt: '2026-12-02T10:00:00.000Z' }];
      return Promise.resolve(null);
    };
    const wrapper = await mountPage();
    await wrapper.get('[data-part="revoke-token"]').trigger('click');
    await wrapper.get('[data-part="personal-access-tokens"] dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="personal-access-tokens"] [data-part="token-state"]').text()).toBe('Revocado');
    expect(wrapper.get('[data-part="personal-access-tokens"] [data-part="saved"]').text()).toBe('Token «ci» revocado.');
  });

  it('closes the dialog on a grant that was already gone, reads the list again and says so on the card’s status line', async () => {
    let reads = 0;
    answers['GET /api/me/mcp-grants'] = () => Promise.resolve({ items: reads++ === 0 ? [GRANT] : [] });
    answers[`DELETE /api/me/mcp-grants/${GRANT.id}`] = () => Promise.reject(refusal(404, 'MCP_GRANT_NOT_FOUND'));
    const wrapper = await mountPage();
    await wrapper.get('[data-part="revoke-connected-ai"]').trigger('click');
    await wrapper.get('[data-part="connected-ais"] dialog form').trigger('submit');
    await flushPromises();
    expect(reads).toBe(2);
    expect(wrapper.find('[data-part="connected-ais"] dialog[open]').exists()).toBe(false);
    expect(wrapper.find('[data-part="connected-ai"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="connected-ais"] [data-part="saved"]').text()).toBe('Claude: esa conexión ya no existía. La lista se actualizó.');
    expect(wrapper.find('[data-part="revoke-refused"]').exists()).toBe(false);
  });

  it('keeps the dialog open with the reason on any other refusal, and the list as it was', async () => {
    answers['GET /api/me/mcp-grants'] = () => Promise.resolve({ items: [GRANT] });
    answers[`DELETE /api/me/mcp-grants/${GRANT.id}`] = () => Promise.reject(refusal(409, 'CONCURRENT_MODIFICATION'));
    const wrapper = await mountPage();
    await wrapper.get('[data-part="revoke-connected-ai"]').trigger('click');
    await wrapper.get('[data-part="connected-ais"] dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="revoke-refused"]').text()).toBe('No se pudo revocar el acceso. Inténtalo de nuevo.');
    expect(wrapper.find('[data-part="connected-ais"] dialog[open]').exists()).toBe(true);
  });

  it('says the outcome of a link the browser came back with, once', async () => {
    query = { link: 'IDENTITY_ALREADY_LINKED', other: 'x' };
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="link-outcome"]').text()).toBe('Esa cuenta ya está vinculada a otro agente.');
    expect(replace).toHaveBeenCalledWith({ query: { other: 'x' } });
  });

  it('saves a preference at once and says it on the card’s status line', async () => {
    answers['PATCH /api/me/preferences'] = (options) => Promise.resolve({ ...preferences, ...(options?.body as object) });
    const wrapper = await mountPage();
    await wrapper.get('[data-part="density"] input[value="compact"]').setValue(true);
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { inboxDensity: 'compact' } });
    expect(wrapper.get('[data-part="preferences"] [data-part="saved"]').text()).toBe('Densidad de la bandeja: Compacta. Guardado.');
  });

  it('saves how the SLA time is written at once, offering the four formats with an example (ADR-0139)', async () => {
    answers['PATCH /api/me/preferences'] = (options) => Promise.resolve({ ...preferences, ...(options?.body as object) });
    const wrapper = await mountPage();
    const select = wrapper.get('[data-part="sla-time-format"] select');
    expect(select.findAll('option').map((option) => [option.attributes('value'), option.text()])).toEqual([
      ['relative', 'Tiempo restante (3 d 4 h)'],
      ['dateTime', 'Fecha y hora (15-10-2026 14:30)'],
      ['auto', 'Automático (tiempo restante bajo 24 h)'],
      ['both', 'Ambos (3 d 4 h · 15-10-2026 14:30)'],
    ]);
    expect((select.element as HTMLSelectElement).value).toBe('relative');
    await select.setValue('dateTime');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { slaTimeFormat: 'dateTime' } });
    expect(wrapper.get('[data-part="preferences"] [data-part="saved"]').text()).toBe('Tiempo del SLA: Fecha y hora (15-10-2026 14:30). Guardado.');
  });

  it('puts a refused preference back and offers to retry under its field', async () => {
    answers['PATCH /api/me/preferences'] = () => Promise.reject(refusal(503, 'API_UNREACHABLE'));
    const wrapper = await mountPage();
    await wrapper.get('[data-part="theme"] select').setValue('dark');
    await flushPromises();
    expect((wrapper.get('[data-part="theme"] select').element as HTMLSelectElement).value).toBe('system');
    expect(wrapper.get('[data-part="theme"] [data-part="field-error"]').text()).toContain('Se mantuvo el valor anterior');
    expect(wrapper.find('[data-part="theme"] [data-part="retry"]').exists()).toBe(true);
  });

  it('ties the SLA hint to the time zone', async () => {
    const wrapper = await mountPage();
    const select = wrapper.get('[data-part="time-zone"] select');
    expect(wrapper.get(`#${select.attributes('aria-describedby') ?? 'none'}`).text()).toBe('Los plazos de SLA siguen el calendario del producto.');
  });

  it('lists every kind of notice with «sonido y aviso», the two that always sound locked with why, never a disabled box', async () => {
    const wrapper = await mountPage();
    const assigned = wrapper.get('[data-kind="TICKET_ASSIGNED"]');
    expect(assigned.get('[data-part="always"]').text()).toContain('Siempre suena');
    expect(assigned.find('input[data-part="alerts"]').exists()).toBe(false); // the bell's column; Slack's box is there too (ADR-0140 §3)
    expect(wrapper.findAll('input[type="checkbox"][disabled]')).toHaveLength(0);
    expect(wrapper.get('[data-kind="CUSTOMER_MESSAGE"] input[data-part="alerts"]').attributes('aria-label')).toBe('El cliente escribió: sonido y aviso');
    expect(wrapper.get('[data-part="notifications"]').text()).toContain('Todo queda siempre en la campana. Elige qué además suena o aparece como aviso, y qué te llega por mensaje directo de Slack.');
  });

  it('saves a notice choice at once', async () => {
    answers['PATCH /api/me/preferences'] = (options) => Promise.resolve({ ...preferences, ...(options?.body as object) });
    const wrapper = await mountPage();
    await wrapper.get('[data-kind="CUSTOMER_MESSAGE"] input[data-part="alerts"]').setValue(false);
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { notifications: { CUSTOMER_MESSAGE: { PANEL: false } } } });
    expect(wrapper.get('[data-part="notifications"] [data-part="saved"]').text()).toBe('El cliente escribió: sin sonido ni aviso. Guardado.');
  });

  // ADR-0140 §3, §5: the Slack column, off by default, and why it can be disabled.
  it('shows Slack off for every kind, and saves a kind turned on at once, as SLACK', async () => {
    answers['PATCH /api/me/preferences'] = (options) => Promise.resolve({ ...preferences, ...(options?.body as object) });
    const wrapper = await mountPage();
    expect(wrapper.findAll('[data-part="notifications"] input[data-part="slack"]').some((box) => (box.element as HTMLInputElement).checked)).toBe(false);
    expect(wrapper.get('[data-kind="SUBSCRIPTION_TICKET"]').text()).toContain('Tickets de lo que sigo');
    await wrapper.get('[data-kind="SLA_BREACHED"] input[data-part="slack"]').setValue(true);
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { notifications: { SLA_BREACHED: { SLACK: true } } } });
    expect(wrapper.get('[data-part="notifications"] [data-part="saved"]').text()).toBe('Un SLA venció por Slack: activado. Guardado.');
    expect((wrapper.get('[data-kind="SLA_BREACHED"] input[data-part="slack"]').element as HTMLInputElement).checked).toBe(true);
  });

  it.each([
    ['ORGANIZATION_OFF', 'Tu organización todavía no activó los mensajes directos de Slack'],
    ['NO_SLACK_USER', 'No encontramos tu usuario de Slack con tu correo'],
  ])('disables the Slack column when %s, and keeps the sound and pop-up column working', async (status, reason) => {
    answers['GET /api/me/slack-direct-messages'] = () => Promise.resolve({ status });
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="slack-reason"]').text()).toBe(reason);
    expect(wrapper.findAll('input[data-part="slack"]').every((box) => box.attributes('disabled') !== undefined)).toBe(true);
    expect(wrapper.get('[data-kind="CUSTOMER_MESSAGE"] input[data-part="alerts"]').attributes('disabled')).toBeUndefined();
  });

  it('disables the Slack column when Slack cannot be reached, and reads it again on retry', async () => {
    answers['GET /api/me/slack-direct-messages'] = () => Promise.reject(refusal(503, 'SLACK_UNAVAILABLE'));
    const wrapper = await mountPage();
    expect(wrapper.find('[data-part="slack-failed"]').exists()).toBe(true);
    expect(wrapper.findAll('input[data-part="slack"]').every((box) => box.attributes('disabled') !== undefined)).toBe(true);
    answers['GET /api/me/slack-direct-messages'] = () => Promise.resolve({ status: 'AVAILABLE' });
    await wrapper.get('[data-part="slack-failed"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="slack-failed"]').exists()).toBe(false);
    expect(wrapper.get('input[data-part="slack"]').attributes('disabled')).toBeUndefined();
  });

  // ADR-0140 §1: «Mis suscripciones».
  it('lists what the agent follows, and says there is nothing yet', async () => {
    const empty = await mountPage();
    expect(empty.get('[data-part="subscriptions-empty"]').text()).toBe('Todavía no sigues ningún contacto ni empresa. Síguelos desde su ficha.');
    answers['GET /api/me/subscriptions'] = () => Promise.resolve({ items: [SUBSCRIPTION] });
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="subscriptions"] [data-part="subscription"]').text()).toContain('Acme Ltda.');
  });

  it('unfollows one at once, reads the list again and says so', async () => {
    let list = [SUBSCRIPTION];
    answers['GET /api/me/subscriptions'] = () => Promise.resolve({ items: list });
    answers[`DELETE /api/me/subscriptions/companies/${SUBSCRIPTION.targetId}`] = () => {
      list = [];
      return Promise.resolve(undefined);
    };
    const wrapper = await mountPage();
    await wrapper.get('[data-part="subscription"] button').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/me/subscriptions/companies/${SUBSCRIPTION.targetId}`, { method: 'DELETE' });
    expect(wrapper.find('[data-part="subscription"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="subscriptions"] [data-part="saved"]').text()).toBe('Dejaste de seguir a «Acme Ltda.».');
  });

  it('keeps the row and says so when the removal is refused', async () => {
    answers['GET /api/me/subscriptions'] = () => Promise.resolve({ items: [SUBSCRIPTION] });
    answers[`DELETE /api/me/subscriptions/companies/${SUBSCRIPTION.targetId}`] = () => Promise.reject(refusal(503, 'API_UNREACHABLE'));
    const wrapper = await mountPage();
    await wrapper.get('[data-part="subscription"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="subscription-refused"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="subscription"]').exists()).toBe(true);
  });

  it('says the list could not be loaded, apart from the other cards, with a retry', async () => {
    answers['GET /api/me/subscriptions'] = () => Promise.reject(refusal(503, 'API_UNREACHABLE'));
    const wrapper = await mountPage();
    expect(wrapper.find('[data-part="subscriptions-failed"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="preferences"]').exists()).toBe(true);
    answers['GET /api/me/subscriptions'] = () => Promise.resolve({ items: [SUBSCRIPTION] });
    await wrapper.get('[data-part="subscriptions-failed"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="subscription"]').exists()).toBe(true);
  });
});
