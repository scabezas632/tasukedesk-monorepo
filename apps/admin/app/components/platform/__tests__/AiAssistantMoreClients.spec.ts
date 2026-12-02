// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import AiAssistantCatalog from '../AiAssistantCatalog.vue';
import AiAssistantPanel from '../AiAssistantPanel.vue';
import { ICON_PATHS } from '../../ui/icons';
import type { IconName } from '../../ui/icons';

/** ADR-0132 §1, §3: ChatGPT, Cursor and Gemini in «Asistentes de IA»: tile, MCP address, third-party notice, revoking disable, and the client id the manual clients need. */
const CLIENTS = ['slackbot', 'claude', 'chatgpt', 'cursor', 'gemini'] as const;
type Client = (typeof CLIENTS)[number];
/** The catalog of the API carries the public client id of Cursor and Gemini CLI (ADR-0132 §3); the panel reads it from there. */
const PRE_REGISTERED: Partial<Record<Client, string>> = { cursor: 'tasuke-cursor', gemini: 'tasuke-gemini-cli' };
const standing = (client: Client, enabled = true) => ({ client, enabled, available: true, unavailableReason: null, ...(PRE_REGISTERED[client] === undefined ? {} : { preRegisteredClientId: PRE_REGISTERED[client] }) });
const MCP_URL = 'https://acme.desk.example/v1/mcp';
const make = (client: Client, enabled = true, props: Record<string, unknown> = {}) =>
  mount(AiAssistantPanel, { props: { standing: standing(client, enabled), busy: false, selfHosted: false, updatedAt: null, mcpUrl: MCP_URL, ...props }, attachTo: document.body });
const box = (wrapper: ReturnType<typeof make>) => wrapper.get<HTMLInputElement>('[data-part="assistant-allow"] input[type="checkbox"]');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the catalog with the five clients', () => {
  it('lists them in order, each with its name and a generic icon of the panel (never a logo)', () => {
    const wrapper = mount(AiAssistantCatalog, {
      props: { catalog: CLIENTS.map((client) => standing(client, false)) },
      global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
    });
    const tiles = wrapper.findAll('[data-part="assistant-tile"]');
    const icons: Record<string, IconName> = { slackbot: 'message', claude: 'sparkle', chatgpt: 'quote', cursor: 'code', gemini: 'link' };

    expect(tiles.map((tile) => tile.get('[data-part="assistant-name"]').text())).toEqual(['Slackbot', 'Claude', 'ChatGPT', 'Cursor', 'Gemini']);
    expect(tiles.map((tile) => tile.attributes('href'))).toEqual(CLIENTS.map((client) => `/platform/ai-assistants/${client}`));
    tiles.forEach((tile, index) => {
      expect(tile.get('[data-part="assistant-icon"] path').attributes('d')).toBe(ICON_PATHS[icons[CLIENTS[index] as string] as IconName]);
      expect(tile.find('[data-part="assistant-logo"]').exists()).toBe(false);
    });
    expect(tiles[4]?.get('[data-part="assistant-description"]').text()).toContain('Antigravity');
    expect(tiles[4]?.get('[data-part="assistant-description"]').text()).toContain('Gemini CLI');
  });
});

describe.each([
  ['chatgpt', 'ChatGPT', 'OpenAI'],
  ['cursor', 'Cursor', 'Cursor'],
  ['gemini', 'Gemini', 'Google'],
] as const)('the page of %s', (client, name, provider) => {
  it('names its provider as the third party before enabling', async () => {
    const wrapper = make(client, false);
    expect(wrapper.get('h2').text()).toBe(name);
    await box(wrapper).setValue(true);
    expect(wrapper.get('[data-part="assistant-third-party"]').text()).toContain(`${name} es una IA de ${provider}, un tercero`);
    wrapper.unmount();
  });

  it('shows the MCP address to copy once enabled, and not while disabled', () => {
    const on = make(client);
    expect(on.get<HTMLInputElement>('[data-part="assistant-mcp-url"] input').element.value).toBe(MCP_URL);
    on.unmount();
    const off = make(client, false);
    expect(off.find('[data-part="assistant-mcp-url"]').exists()).toBe(false);
    off.unmount();
  });

  it('says that disabling cuts the next call and revokes the agents’ authorizations', async () => {
    const wrapper = make(client);
    await box(wrapper).setValue(false);
    await flushPromises();
    expect(wrapper.get('[data-part="assistant-disable-text"]').text()).toBe(
      `${name} deja de consultar Tasuke Desk desde su siguiente llamada y se revocan las autorizaciones de los agentes que lo conectaron. Si lo habilitas otra vez, cada agente tendrá que autorizarlo de nuevo.`,
    );
    expect(wrapper.get('[data-part="assistant-disable-confirm"]').text()).toBe('Deshabilitar y revocar');
    wrapper.unmount();
  });
});

describe('the client id and the configuration to copy', () => {
  it('Cursor shows its pre-registered client id and the mcp.json with the MCP address', () => {
    const wrapper = make('cursor');
    const manual = wrapper.get('[data-part="assistant-manual-config"]');

    expect(manual.get<HTMLInputElement>('[data-part="assistant-client-id"] input').element.value).toBe('tasuke-cursor');
    expect(manual.text()).toContain('~/.cursor/mcp.json');
    expect(JSON.parse(manual.get('[data-part="assistant-config-snippet"]').text())).toEqual({
      mcpServers: { 'tasuke-desk': { url: MCP_URL, auth: { CLIENT_ID: 'tasuke-cursor' } } },
    });
    expect(manual.get('[data-part="assistant-config-note"]').text()).toContain('Cursor primero intenta con los metadatos de su propio cliente');
    expect(manual.find('[data-part="assistant-config-copy"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('Gemini shows the Gemini CLI client id and settings.json, and says Antigravity needs only the address', () => {
    const wrapper = make('gemini');
    const manual = wrapper.get('[data-part="assistant-manual-config"]');

    expect(manual.get<HTMLInputElement>('[data-part="assistant-client-id"] input').element.value).toBe('tasuke-gemini-cli');
    expect(manual.text()).toContain('~/.gemini/settings.json');
    expect(JSON.parse(manual.get('[data-part="assistant-config-snippet"]').text())).toEqual({
      mcpServers: { 'tasuke-desk': { httpUrl: MCP_URL, oauth: { enabled: true, clientId: 'tasuke-gemini-cli' } } },
    });
    expect(manual.get('[data-part="assistant-config-note"]').text()).toContain('Antigravity solo necesita la dirección');
    wrapper.unmount();
  });

  it('shows the client id the catalog carries, not a constant of the panel', () => {
    const wrapper = mount(AiAssistantPanel, {
      props: { standing: { ...standing('cursor'), preRegisteredClientId: 'tasuke-other-id' }, busy: false, selfHosted: false, updatedAt: null, mcpUrl: MCP_URL },
      attachTo: document.body,
    });
    expect(wrapper.get<HTMLInputElement>('[data-part="assistant-client-id"] input').element.value).toBe('tasuke-other-id');
    expect(wrapper.get('[data-part="assistant-config-snippet"]').text()).toContain('tasuke-other-id');
    wrapper.unmount();
  });

  it.each(['chatgpt', 'claude', 'slackbot'] as const)('%s shows no client id nor configuration', (client) => {
    const wrapper = make(client);
    expect(wrapper.find('[data-part="assistant-manual-config"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="assistant-client-id"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each(['cursor', 'gemini'] as const)('%s shows nothing while disabled or without an address', (client) => {
    const off = make(client, false);
    expect(off.find('[data-part="assistant-manual-config"]').exists()).toBe(false);
    off.unmount();
    const noUrl = make(client, true, { mcpUrl: undefined });
    expect(noUrl.find('[data-part="assistant-manual-config"]').exists()).toBe(false);
    noUrl.unmount();
  });
});
