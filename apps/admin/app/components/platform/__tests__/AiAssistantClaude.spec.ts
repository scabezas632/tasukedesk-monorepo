// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import AiAssistantCatalog from '../AiAssistantCatalog.vue';
import AiAssistantPanel from '../AiAssistantPanel.vue';
import { ICON_PATHS } from '../../ui/icons';

/** ADR-0103 §6, §9: Claude in «Asistentes de IA»: its copy, Anthropic as the third party, the MCP address to share and a disable that revokes the agents' authorizations. */
type Standing = { client: 'claude' | 'slackbot'; enabled: boolean; available: boolean; unavailableReason: null };
const claude = (enabled: boolean): Standing => ({ client: 'claude', enabled, available: true, unavailableReason: null });
const MCP_URL = 'https://acme.desk.example/v1/mcp';
const make = (standing: Standing, props: Record<string, unknown> = {}) =>
  mount(AiAssistantPanel, { props: { standing, busy: false, selfHosted: false, updatedAt: null, mcpUrl: MCP_URL, ...props }, attachTo: document.body });
const box = (wrapper: ReturnType<typeof make>) => wrapper.get<HTMLInputElement>('[data-part="assistant-allow"] input[type="checkbox"]');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Claude in the catalog', () => {
  it('has a tile with its name, its line and a generic sparkle icon (no official logo)', () => {
    const wrapper = mount(AiAssistantCatalog, { props: { catalog: [claude(false)] }, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });
    expect(wrapper.text()).toContain('Claude');
    expect(wrapper.text()).toContain('Claude web, Desktop y Claude Code; cada agente lo conecta por su cuenta.');
    expect(wrapper.find('[data-part="assistant-logo"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="assistant-mark"] [data-part="assistant-icon"] path').attributes('d')).toBe(ICON_PATHS.sparkle);
    wrapper.unmount();
  });
});

describe('the page of Claude', () => {
  it('says what it is and names Anthropic as the third party before enabling', async () => {
    const wrapper = make(claude(false));
    expect(wrapper.get('h2').text()).toBe('Claude');
    expect(wrapper.text()).toContain('No necesita Slack.');
    await box(wrapper).setValue(true);
    const notice = wrapper.get('[data-part="assistant-third-party"]');
    expect(notice.text()).toContain('Claude es una IA de Anthropic, un tercero');
    expect(notice.text()).toContain('Las respuestas las procesa la IA de Anthropic');
    wrapper.unmount();
  });

  it('shows the organization’s MCP address to copy once it is enabled', () => {
    const wrapper = make(claude(true));
    const field = wrapper.get('[data-part="assistant-mcp-url"]');
    expect(field.get('input').element.value).toBe(MCP_URL);
    expect(field.text()).toContain('Dirección del servidor MCP');
    expect(field.text()).toContain('Compártela con los agentes: cada uno la agrega en su Claude.');
    wrapper.unmount();
  });

  it.each([
    ['while it is disabled', claude(false), MCP_URL],
    ['without an address from the panel', claude(true), undefined],
  ])('shows no address %s', (_label, standing, mcpUrl) => {
    const wrapper = make(standing, { mcpUrl });
    expect(wrapper.find('[data-part="assistant-mcp-url"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('never shows the address for Slackbot, which Slack calls by itself', () => {
    const wrapper = make({ client: 'slackbot', enabled: true, available: true, unavailableReason: null });
    expect(wrapper.find('[data-part="assistant-mcp-url"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says that disabling cuts the next call and revokes the authorizations of the agents who connected it', async () => {
    const wrapper = make(claude(true));
    await box(wrapper).setValue(false);
    await flushPromises();
    const text = wrapper.get('[data-part="assistant-disable-text"]').text();
    expect(text).toBe(
      'Claude deja de consultar Tasuke Desk desde su siguiente llamada y se revocan las autorizaciones de los agentes que lo conectaron. Si lo habilitas otra vez, cada agente tendrá que autorizarlo de nuevo.',
    );
    expect(wrapper.get('[data-part="assistant-disable-confirm"]').text()).toBe('Deshabilitar y revocar');
    wrapper.unmount();
  });
});
