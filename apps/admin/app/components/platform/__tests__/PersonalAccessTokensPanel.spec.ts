// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminPersonalAccessToken } from '@tasuke/sdk';
import { setDisplayTimeZone } from '../../../utils/format';
import type { AgentChoice } from '../../../utils/personal-access-tokens';
import PersonalAccessTokensPanel from '../PersonalAccessTokensPanel.vue';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
const agents: AgentChoice[] = [
  { id: 'a1', displayName: 'Ada Admin', active: true },
  { id: 'a2', displayName: 'Barbara', active: true },
];
const token = (overrides: Partial<AdminPersonalAccessToken>): AdminPersonalAccessToken => ({ id: 't1', agentId: 'a1', name: 'ci', prefix: 'abcd1234abcd1234', createdAt: '2026-11-07T13:05:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', lastUsedAt: '2026-11-08T09:30:00.000Z', revokedAt: null, ...overrides });
const tokens: AdminPersonalAccessToken[] = [
  token({ id: 't1' }),
  token({ id: 't2', agentId: 'a2', name: 'script', prefix: '1111222233334444', expiresAt: null, lastUsedAt: null }),
  token({ id: 't3', agentId: 'zz', name: 'old', prefix: '9999888877776666', expiresAt: null, revokedAt: '2026-10-05T12:00:00.000Z' }),
];

function make(props: Record<string, unknown> = {}) {
  const revoke = vi.fn<(token: AdminPersonalAccessToken) => Promise<Outcome>>(() => Promise.resolve({ ok: true } as const));
  const wrapper = mount(PersonalAccessTokensPanel, { attachTo: document.body, props: { enabled: true, switchBusy: false, tokens, agents, filter: '', hasMore: false, loadingMore: false, revoke, ...props } });
  return { wrapper, revoke };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialogOf = (wrapper: W, text: string) => wrapper.findAll('dialog').find((d) => d.text().includes(text))!;

// ADR-0131 §4: «Tokens de acceso personal» of the organization's administration.
describe('the personal access tokens of the organization', () => {
  afterEach(() => {
    setDisplayTimeZone(null);
    document.body.innerHTML = '';
  });

  it('shows the organization switch as it is, and asks to change it', async () => {
    const { wrapper } = make({ enabled: false });
    const toggle = wrapper.get('[data-part="tokens-switch"] [role="switch"]');
    expect(toggle.attributes('aria-checked')).toBe('false');
    expect(wrapper.get('[data-part="tokens-switch"]').text()).toContain('todos los tokens dejan de funcionar al instante');
    expect(wrapper.get('[data-part="tokens-switch"]').text()).toContain('funcionan de nuevo los que no estén revocados ni vencidos');
    await toggle.trigger('click');
    expect(wrapper.emitted('change')).toEqual([[true]]);
  });

  it('cannot be pressed while a change is on its way', () => {
    const { wrapper } = make({ switchBusy: true });
    expect(wrapper.get('[data-part="tokens-switch"] [role="switch"]').attributes('disabled')).toBeDefined();
  });

  it('lists the tokens of every agent by the agent’s name, with prefix, creation, expiry, last use and state, never a secret', () => {
    setDisplayTimeZone('America/Santiago');
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['ci', 'script', 'old']);
    expect(row(wrapper, 'ci').get('[data-part="agent"]').text()).toBe('Ada Admin');
    expect(row(wrapper, 'script').get('[data-part="agent"]').text()).toBe('Barbara');
    expect(row(wrapper, 'old').get('[data-part="agent"]').text()).toBe('Agente desconocido');
    expect(row(wrapper, 'ci').get('[data-part="prefix"]').text()).toBe('Prefijo abcd1234abcd1234');
    expect(row(wrapper, 'ci').get('[data-part="created"]').text()).toBe('Creado el 7 nov 2026');
    expect(row(wrapper, 'ci').get('[data-part="expiry"]').text()).toContain('Vence el');
    expect(row(wrapper, 'script').get('[data-part="expiry"]').text()).toBe('Sin vencimiento');
    expect(row(wrapper, 'ci').get('[data-part="use"]').text()).toBe('Usado el 8 nov 2026');
    expect(row(wrapper, 'script').get('[data-part="use"]').text()).toBe('Nunca');
    expect(row(wrapper, 'old').get('[data-part="state"]').text()).toBe('Revocado');
    expect(row(wrapper, 'old').get('[data-part="use"]').text()).toBe('Revocado el 5 oct 2026');
    expect(wrapper.text()).not.toContain('tsp_');
  });

  // ADR-0134 §3: the logged-in agent first, then the others by name.
  it('puts the logged-in agent first in the agent filter, then the others by name', () => {
    const more: AgentChoice[] = [{ id: 'z', displayName: 'Zoe', active: true }, ...agents];
    expect(make({ agents: more, meId: 'z' }).wrapper.findAll('[data-part="filter"] option').map((o) => o.text())).toEqual(['Todos los agentes', 'Zoe', 'Ada Admin', 'Barbara']);
    expect(make({ agents: more }).wrapper.findAll('[data-part="filter"] option').map((o) => o.text())).toEqual(['Todos los agentes', 'Ada Admin', 'Barbara', 'Zoe']);
  });

  it('filters by agent, naming every agent, and says when the agent has no tokens', async () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="filter"] option').map((o) => o.text())).toEqual(['Todos los agentes', 'Ada Admin', 'Barbara']);
    await wrapper.get('[data-part="filter"] select').setValue('a2');
    expect(wrapper.emitted('update:filter')).toEqual([['a2']]);
    const filtered = make({ tokens: [], filter: 'a2' });
    expect(filtered.wrapper.text()).toContain('Este agente no tiene tokens');
    const empty = make({ tokens: [] });
    expect(empty.wrapper.text()).toContain('Aún no hay tokens');
  });

  it('revokes the token of any agent only after a confirmation that names it', async () => {
    const { wrapper, revoke } = make();
    expect(row(wrapper, 'old').find('[data-part="revoke"]').exists()).toBe(false);
    await row(wrapper, 'script').get('[data-part="revoke"]').trigger('click');
    expect(revoke).not.toHaveBeenCalled();
    const dialog = dialogOf(wrapper, '¿Revocar el token script?');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(revoke).toHaveBeenCalledWith(tokens[1]);
    expect(wrapper.findAll('dialog[open]')).toHaveLength(0);
  });

  it('keeps the dialog open with the reason when the revocation is refused', async () => {
    const { wrapper } = make({ revoke: () => Promise.resolve({ ok: false, code: 'PERSONAL_ACCESS_TOKEN_NOT_FOUND' }) });
    await row(wrapper, 'ci').get('[data-part="revoke"]').trigger('click');
    const dialog = dialogOf(wrapper, '¿Revocar el token ci?');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toContain('El token ya no existe.');
  });

  it('asks for the next page, and says the page could not be added', async () => {
    const { wrapper } = make({ hasMore: true, loadMoreError: 'UNKNOWN' });
    expect(wrapper.find('[data-part="load-more-error"]').exists()).toBe(true);
    await wrapper.get('[data-part="load-more"]').trigger('click');
    expect(wrapper.emitted('load-more')).toHaveLength(1);
  });
});
