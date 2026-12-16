// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { McpClients } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import ProductMcpContentPanel from '../ProductMcpContentPanel.vue';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
const clients = {
  updatedAt: null,
  catalog: [],
  clients: [
    { client: 'slackbot', ...OFF, internalNotes: true, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false },
    { client: 'claude', ...OFF, internalNotes: true, conversation: true, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false },
  ],
} as McpClients;
const make = (content = { ...OFF, mayConfigure: true }, list: McpClients | null = clients) =>
  mount(ProductMcpContentPanel, { props: { productName: 'iBuilder', content, clients: list, busy: false }, attachTo: document.body });
const toggle = (wrapper: ReturnType<typeof make>, kind: string) => wrapper.get(`[data-part="product-mcp-content-${kind}"] button[role="switch"]`);

afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0104 §7, §8: the MCP content switches of a product, each one turned on after the warning that names the assistants that would receive it. */
describe('the MCP content switches of a product', () => {
  it('shows the five switches off by default, each naming the assistants with that permission', () => {
    const wrapper = make();
    expect(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments'].map((kind) => toggle(wrapper, kind).attributes('aria-checked'))).toEqual(['false', 'false', 'false', 'false', 'false']);
    expect(wrapper.get('[data-kind="attachments"]').text()).toContain('Adjuntos');
    expect(wrapper.get('[data-kind="internalNotes"]').text()).toContain('Lo reciben: Slackbot y Claude.');
    expect(wrapper.find('[data-part="product-mcp-content-read-only"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('turns a kind on only after its warning, with every provider and, as Slackbot has the permission, the external Slack channel, is accepted', async () => {
    const wrapper = make();
    await toggle(wrapper, 'internalNotes').trigger('click');

    const text = wrapper.get('[data-part="mcp-content-warning"]').text();
    expect(text).toContain('Notas internas llega a terceros: Slack y Anthropic');
    expect(text).toContain('Slack Connect');
    expect(wrapper.emitted('change')).toBeUndefined();

    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([[{ ...OFF, internalNotes: true }]]);
    wrapper.unmount();
  });

  it('says that turning on a kind no assistant may receive has no effect yet', async () => {
    const wrapper = make();
    await toggle(wrapper, 'escalationDialogue').trigger('click');

    expect(wrapper.get('[data-part="mcp-content-no-clients"]').text()).toContain('Ningún asistente tiene este permiso todavía');
    wrapper.unmount();
  });

  it('turns a kind off at once, keeping the others', async () => {
    const wrapper = make({ ...OFF, conversation: true, ticketData: true, mayConfigure: true });
    await toggle(wrapper, 'conversation').trigger('click');

    expect(wrapper.emitted('change')).toEqual([[{ ...OFF, ticketData: true }]]);
    wrapper.unmount();
  });

  it('shows the switches disabled, saying who may change them, to who may not', () => {
    const wrapper = make({ ...OFF, internalNotes: true, mayConfigure: false });

    expect(toggle(wrapper, 'internalNotes').attributes('aria-checked')).toBe('true');
    expect(toggle(wrapper, 'internalNotes').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-part="product-mcp-content-read-only"]').text()).toContain('Solo el administrador de la organización');
    wrapper.unmount();
  });

  it('keeps every kind it cannot warn about off while the assistants of the organization are not known, and says so; turning a kind off still works', async () => {
    const wrapper = make({ ...OFF, conversation: true, mayConfigure: true }, null);

    expect(wrapper.get('[data-part="product-mcp-content-clients-unknown"]').text()).toContain('No pudimos leer');
    expect(toggle(wrapper, 'internalNotes').attributes('disabled')).toBeDefined();
    await toggle(wrapper, 'internalNotes').trigger('click');
    expect(wrapper.find('[data-part="mcp-content-warning"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="mcp-content-no-clients"]').exists()).toBe(false);

    await toggle(wrapper, 'conversation').trigger('click');
    expect(wrapper.emitted('change')).toEqual([[OFF]]);
    wrapper.unmount();
  });

  it('says no assistant receives a kind only when the list is known and empty', async () => {
    const wrapper = make({ ...OFF, mayConfigure: true }, { ...clients, clients: [] });
    expect(wrapper.find('[data-part="product-mcp-content-clients-unknown"]').exists()).toBe(false);
    await toggle(wrapper, 'conversation').trigger('click');
    expect(wrapper.find('[data-part="mcp-content-no-clients"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps the warning of one kind open when another kind is saved meanwhile', async () => {
    const wrapper = make({ ...OFF, mayConfigure: true });
    await toggle(wrapper, 'internalNotes').trigger('click');

    await wrapper.setProps({ content: { ...OFF, ticketData: true, mayConfigure: true } });
    expect(wrapper.get('[data-part="mcp-content-warning"]').attributes('data-kind')).toBe('internalNotes');

    await wrapper.setProps({ content: { ...OFF, ticketData: true, internalNotes: true, mayConfigure: true } });
    expect(wrapper.find('[data-part="mcp-content-warning"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
