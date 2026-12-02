// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnMcpGrant } from '@tasuke/sdk';
import { setDisplayTimeZone } from '../../../utils/format';
import ProfileConnectedAisCard from '../ProfileConnectedAisCard.vue';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
const claude: OwnMcpGrant = { id: '019a0000-0000-7000-8000-0000000000c1', client: 'claude', clientName: 'Claude', connectedAt: '2026-11-07T13:05:00.000Z', lastActiveAt: '2026-11-08T09:30:00.000Z' };
const code: OwnMcpGrant = { id: '019a0000-0000-7000-8000-0000000000c2', client: 'claude', clientName: 'Claude Code', connectedAt: '2026-11-08T10:00:00.000Z', lastActiveAt: null };
const remote: OwnMcpGrant = { id: '019a0000-0000-7000-8000-0000000000c3', client: 'mcp-remote', clientName: 'mcp-remote', connectedAt: '2026-11-09T10:00:00.000Z', lastActiveAt: null };
const MCP_URL = 'https://acme.desk.example.com/v1/mcp';

const card = (props: { grants?: OwnMcpGrant[] | undefined; failed?: boolean; mcpUrl?: string; revoke?: (grant: OwnMcpGrant) => Promise<Outcome> } = {}) =>
  mount(ProfileConnectedAisCard, {
    attachTo: document.body,
    props: { grants: props.grants, failed: props.failed ?? false, mcpUrl: props.mcpUrl, revoke: props.revoke ?? (() => Promise.resolve({ ok: true } as const)) },
  });


// ADR-0103 §7: «IAs conectadas» in «Mi perfil»: the agent's own OAuth grants, with a revocation that is confirmed first.
describe('the «IAs conectadas» card', () => {
  afterEach(() => {
    setDisplayTimeZone(null);
    document.body.innerHTML = '';
  });

  it('lists each grant with its mark, its name, when it was connected and its last activity, in the agent’s time zone', () => {
    setDisplayTimeZone('America/Santiago');
    const wrapper = card({ grants: [claude, code] });
    expect(wrapper.get('h2').text()).toBe('IAs conectadas');
    const rows = wrapper.findAll('[data-part="connected-ai"]');
    expect(rows.map((row) => row.get('[data-part="connected-ai-name"]').text())).toEqual(['Claude', 'Claude Code']);
    expect(rows[0]?.get('[data-part="assistant-mark"]').attributes('data-client')).toBe('claude');
    expect(rows[0]?.get('[data-part="connected-at"]').text()).toBe('Conectada: 7 nov 2026, 10:05');
    expect(rows[0]?.get('[data-part="connected-at"] time').attributes('datetime')).toBe(claude.connectedAt);
    expect(rows[0]?.get('[data-part="last-active"]').text()).toBe('Última actividad: 8 nov 2026, 06:30');
    expect(rows[1]?.get('[data-part="last-active"]').text()).toBe('Sin actividad todavía');
  });

  it('names an mcp-remote grant in the panel\'s language (ADR-0133 §1), keeps the API name of the others, and says it in the revocation dialog', async () => {
    const wrapper = card({ grants: [claude, code, remote] });
    expect(wrapper.findAll('[data-part="connected-ai-name"]').map((name) => name.text())).toEqual(['Claude', 'Claude Code', 'mcp-remote (aplicación local)']);
    await wrapper.findAll('[data-part="revoke-connected-ai"]')[2]?.trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain('¿Revocar el acceso de mcp-remote (aplicación local)?');
  });

  it('says no AI is connected and offers the organization’s MCP address to copy', () => {
    const wrapper = card({ grants: [], mcpUrl: MCP_URL });
    const empty = wrapper.get('[data-part="connected-ais-empty"]');
    expect(empty.text()).toContain('Ninguna IA está conectada con tu cuenta.');
    expect(empty.get('input').element.value).toBe(MCP_URL);
    expect(empty.text()).toContain('Si tu organización habilitó una IA en «Asistentes de IA» (Claude, ChatGPT, Cursor o Gemini), agrega esta dirección como servidor MCP en ella y entra con tu cuenta.');
    expect(wrapper.find('[data-part="connected-ai"]').exists()).toBe(false);
  });

  it('says the list could not be read and retries on request', async () => {
    const wrapper = card({ failed: true });
    expect(wrapper.get('[data-part="connected-ais-failed"]').text()).toContain('No se pudo cargar');
    await wrapper.get('[data-part="connected-ais-retry"]').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('revokes only after the confirmation, naming the client, and closes the dialog once it is done', async () => {
    const revoke = vi.fn<(grant: OwnMcpGrant) => Promise<{ ok: true }>>(() => Promise.resolve({ ok: true } as const));
    const wrapper = card({ grants: [claude], revoke });
    await wrapper.get('[data-part="revoke-connected-ai"]').trigger('click');
    await flushPromises();
    expect(revoke).not.toHaveBeenCalled();
    expect(wrapper.get('dialog').text()).toContain('¿Revocar el acceso de Claude?');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(revoke).toHaveBeenCalledWith(claude);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
  });

  it('keeps the dialog open with the reason when the revocation is refused, stays free and lets a second try go through', async () => {
    const revoke = vi
      .fn<(grant: OwnMcpGrant) => Promise<Outcome>>()
      .mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' })
      .mockResolvedValueOnce({ ok: true });
    const wrapper = card({ grants: [claude], revoke });
    await wrapper.get('[data-part="revoke-connected-ai"]').trigger('click');
    await flushPromises();
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="revoke-refused"]').text()).toBe('No se pudo revocar el acceso. Inténtalo de nuevo.');
    expect(wrapper.find('dialog[open]').exists()).toBe(true);
    expect(wrapper.get('dialog button[type="submit"]').attributes('aria-busy')).toBeUndefined();
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
  });

  it('never shows the failed notice for a revocation that went through', async () => {
    const wrapper = card({ grants: [claude, code] });
    await wrapper.get('[data-part="revoke-connected-ai"]').trigger('click');
    await flushPromises();
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(wrapper.find('[data-part="revoke-refused"]').exists()).toBe(false);
  });

  it('is free again after a revocation that threw: it says it failed and a second try goes through', async () => {
    const revoke = vi.fn<(grant: OwnMcpGrant) => Promise<Outcome>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true });
    const wrapper = card({ grants: [claude], revoke });
    await wrapper.get('[data-part="revoke-connected-ai"]').trigger('click');
    await flushPromises();
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog button[type="submit"]').attributes('aria-busy')).toBeUndefined();
    expect(wrapper.get('[data-part="revoke-refused"]').text()).toContain('No se pudo revocar el acceso. Inténtalo de nuevo.');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
  });
});
