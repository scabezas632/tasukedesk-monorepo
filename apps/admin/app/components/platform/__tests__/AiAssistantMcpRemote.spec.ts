// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { McpClientStanding } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import AiAssistantCatalog from '../AiAssistantCatalog.vue';
import AiAssistantPanel from '../AiAssistantPanel.vue';
import { ICON_PATHS } from '../../ui/icons';
import { MCP_REMOTE_VERSION } from '../../../utils/ai-assistants';
import { i18n, setLocale } from '../../../test-support/setup';

/** ADR-0133 §1, §3, §5: `mcp-remote` in «Asistentes de IA»: tile, its own third-party notice, the Claude Desktop block, the requirements and the links to the apps with their own client. */
const MCP_URL = 'https://acme.desk.example/v1/mcp';
const CLIENTS = ['slackbot', 'claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote'] as const satisfies readonly McpClientStanding['client'][];
const PRE_REGISTERED: Record<string, string> = { cursor: 'tasuke-cursor', gemini: 'tasuke-gemini-cli', 'mcp-remote': 'tasuke-mcp-remote' };
const standing = (client: McpClientStanding['client'], enabled = true, preRegisteredClientId: string | undefined = PRE_REGISTERED[client]) => ({
  client,
  enabled,
  available: true,
  unavailableReason: null,
  ...(preRegisteredClientId === undefined ? {} : { preRegisteredClientId }),
});
const stubs = { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } };
const make = (enabled = true, props: Record<string, unknown> = {}, preRegisteredClientId?: string) =>
  mount(AiAssistantPanel, {
    props: { standing: standing('mcp-remote', enabled, preRegisteredClientId ?? PRE_REGISTERED['mcp-remote']), busy: false, selfHosted: false, updatedAt: null, mcpUrl: MCP_URL, ...props },
    attachTo: document.body,
    global: { stubs },
  });
const box = (wrapper: ReturnType<typeof make>) => wrapper.get<HTMLInputElement>('[data-part="assistant-allow"] input[type="checkbox"]');

afterEach(() => {
  document.body.innerHTML = '';
  setLocale('es');
});

describe('the catalog with mcp-remote', () => {
  it('lists it last, with its name from i18n and the generic plug icon (never a logo)', () => {
    const wrapper = mount(AiAssistantCatalog, { props: { catalog: CLIENTS.map((client) => standing(client, false)) }, global: { stubs } });
    const tiles = wrapper.findAll('[data-part="assistant-tile"]');

    expect(tiles).toHaveLength(6);
    const last = tiles[5];
    expect(last?.get('[data-part="assistant-name"]').text()).toBe('mcp-remote (aplicación local)');
    expect(last?.attributes('href')).toBe('/platform/ai-assistants/mcp-remote');
    expect(last?.get('[data-part="assistant-icon"] path').attributes('d')).toBe(ICON_PATHS.plug);
    expect(last?.find('[data-part="assistant-logo"]').exists()).toBe(false);
  });

  it('names it in English through the same hyphenated key', () => {
    setLocale('en');
    const wrapper = mount(AiAssistantCatalog, { props: { catalog: [standing('mcp-remote', false)] }, global: { stubs } });
    expect(wrapper.get('[data-part="assistant-name"]').text()).toBe('mcp-remote (local app)');
    expect(i18n.global.locale.value).toBe('en');
  });
});

describe('the page of mcp-remote', () => {
  it('names the app each agent runs, not a provider, as the third party before enabling', async () => {
    const wrapper = make(false);
    expect(wrapper.get('h2').text()).toBe('mcp-remote (aplicación local)');
    await box(wrapper).setValue(true);
    const notice = wrapper.get('[data-part="assistant-third-party"]').text();

    expect(notice).toContain('mcp-remote (aplicación local): Tasuke Desk no sabe qué IA recibe el contenido');
    expect(notice).toContain('Claude Desktop, Cursor u otra que lea servidores locales');
    expect(notice).not.toContain('es una IA de');
    wrapper.unmount();
  });

  it('says that disabling cuts the next call and revokes the agents’ authorizations', async () => {
    const wrapper = make();
    await box(wrapper).setValue(false);
    await flushPromises();
    expect(wrapper.get('[data-part="assistant-disable-text"]').text()).toBe(
      'mcp-remote (aplicación local) deja de consultar Tasuke Desk desde su siguiente llamada y se revocan las autorizaciones de los agentes que lo conectaron. Si lo habilitas otra vez, cada agente tendrá que autorizarlo de nuevo.',
    );
    expect(wrapper.get('[data-part="assistant-disable-confirm"]').text()).toBe('Deshabilitar y revocar');
    wrapper.unmount();
  });

  it('shows the MCP address and the Claude Desktop block: file, catalog client id, pinned bridge and address', () => {
    const wrapper = make();
    const manual = wrapper.get('[data-part="assistant-manual-config"]');

    expect(wrapper.get<HTMLInputElement>('[data-part="assistant-mcp-url"] input').element.value).toBe(MCP_URL);
    expect(manual.text()).toContain('claude_desktop_config.json');
    expect(manual.get<HTMLInputElement>('[data-part="assistant-client-id"] input').element.value).toBe('tasuke-mcp-remote');
    expect(JSON.parse(manual.get('[data-part="assistant-config-snippet"]').text())).toEqual({
      mcpServers: { 'tasuke-desk': { command: 'npx', args: ['-y', `mcp-remote@${MCP_REMOTE_VERSION}`, MCP_URL, '--static-oauth-client-info', '{"client_id":"tasuke-mcp-remote"}'] } },
    });
    expect(manual.get('[data-part="assistant-config-note"]').text()).toBe('Es la configuración para Claude Desktop. El ID de cliente es público y no es un secreto.');
    expect(manual.find('[data-part="assistant-config-copy"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('takes the client id from the catalog, never a literal of the panel', () => {
    const wrapper = make(true, {}, 'tasuke-other-id');
    expect(wrapper.get<HTMLInputElement>('[data-part="assistant-client-id"] input').element.value).toBe('tasuke-other-id');
    expect(wrapper.get('[data-part="assistant-config-snippet"]').text()).toContain('tasuke-other-id');
    wrapper.unmount();
  });

  it('shows no block while disabled or without an address, but still the requirements', () => {
    const off = make(false);
    expect(off.find('[data-part="assistant-manual-config"]').exists()).toBe(false);
    expect(off.find('[data-part="assistant-local-app-requirements"]').exists()).toBe(true);
    off.unmount();
    const noUrl = make(true, { mcpUrl: undefined });
    expect(noUrl.find('[data-part="assistant-manual-config"]').exists()).toBe(false);
    noUrl.unmount();
  });

  it('says what is needed: Node.js 18, local servers allowed, where the file is, the restart and where the tokens stay', () => {
    const wrapper = make();
    const requirements = wrapper.get('[data-part="assistant-local-app-requirements"]').findAll('li').map((item) => item.text());

    expect(requirements).toEqual([
      'Hace falta Node.js 18 o posterior en el computador del agente.',
      'La organización de Claude (o la aplicación) tiene que permitir los servidores MCP locales.',
      'Claude Desktop guarda la configuración en el archivo claude_desktop_config.json, que se abre desde Configuración → Desarrollador.',
      'Reinicia Claude Desktop después de editar el archivo.',
      'Los tokens quedan en la carpeta ~/.mcp-auth de ese computador. Bórrala si dejas de usar esa máquina; también puedes revocar la conexión en «IAs conectadas» de tu perfil.',
    ]);
    expect(wrapper.get('[data-part="assistant-local-app-version"]').text()).toContain(`Versión recomendada de mcp-remote: ${MCP_REMOTE_VERSION}.`);
    wrapper.unmount();
  });

  it('says the apps that connect by themselves have their own client, and links to the pages of Cursor and Gemini', () => {
    const wrapper = make();
    const native = wrapper.get('[data-part="assistant-local-app-native"]');

    expect(native.text()).toContain('tienen su propio cliente');
    expect(native.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Cursor', '/platform/ai-assistants/cursor'],
      ['Gemini', '/platform/ai-assistants/gemini'],
    ]);
    wrapper.unmount();
  });

  it('writes it all in English with the same structure', () => {
    setLocale('en');
    const wrapper = make();
    expect(wrapper.get('h2').text()).toBe('mcp-remote (local app)');
    expect(wrapper.get('[data-part="assistant-local-app-requirements"]').text()).toContain('Node.js 18 or later');
    expect(wrapper.get('[data-part="assistant-config-note"]').text()).toContain('configuration for Claude Desktop');
    wrapper.unmount();
  });

  it.each(['cursor', 'gemini', 'claude', 'chatgpt'] as const)('%s shows none of the mcp-remote guide', (client) => {
    const wrapper = mount(AiAssistantPanel, { props: { standing: standing(client), busy: false, selfHosted: false, updatedAt: null, mcpUrl: MCP_URL }, attachTo: document.body, global: { stubs } });
    expect(wrapper.find('[data-part="assistant-local-app-guide"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
