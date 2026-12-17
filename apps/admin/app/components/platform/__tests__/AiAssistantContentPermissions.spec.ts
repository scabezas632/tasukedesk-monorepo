// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import AiAssistantContentPermissions from '../AiAssistantContentPermissions.vue';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
const make = (client: string, permissions: Record<string, boolean> = OFF) => mount(AiAssistantContentPermissions, { props: { client, permissions, busy: false }, attachTo: document.body });
const box = (wrapper: ReturnType<typeof make>, kind: string) => wrapper.get<HTMLInputElement>(`[data-part="assistant-content-${kind}"] input[type="checkbox"]`);

afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0104 §7, §8: the content permissions of one AI assistant, each one turned on only after its third-party warning is accepted. */
describe('the content permissions of an AI assistant', () => {
  it('shows the five kinds, each off by default', () => {
    const wrapper = make('claude');
    expect(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments'].map((kind) => box(wrapper, kind).element.checked)).toEqual([false, false, false, false, false]);
    expect(wrapper.text()).toContain('Conversación pública');
    expect(wrapper.text()).toContain('Diálogo de la derivación');
    wrapper.unmount();
  });

  it('offers the attachments permission to OAuth clients with the third-party notice, and never to Slackbot (ADR-0157 §1)', async () => {
    const wrapper = make('claude');
    expect(wrapper.text()).toContain('Adjuntos');
    await box(wrapper, 'attachments').setValue(true);
    expect(wrapper.get('[data-part="mcp-content-warning"]').text()).toContain('Adjuntos llega a terceros: Anthropic');
    expect(wrapper.get('[data-part="mcp-content-warning"]').text()).toContain('procesa el LLM de Anthropic');
    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([['attachments', true]]);
    wrapper.unmount();

    const slackbot = make('slackbot');
    expect(slackbot.find('[data-part="assistant-content-attachments"]').exists()).toBe(false);
    expect(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData'].every((kind) => slackbot.find(`[data-part="assistant-content-${kind}"]`).exists())).toBe(true);
    slackbot.unmount();
  });

  it('turns a kind on only after its warning, which names the provider, is accepted', async () => {
    const wrapper = make('claude');
    await box(wrapper, 'internalNotes').setValue(true);

    const warning = wrapper.get('[data-part="mcp-content-warning"]');
    expect(warning.text()).toContain('Notas internas llega a terceros: Anthropic');
    expect(warning.text()).toContain('El trabajo interno de la mesa de ayuda lo procesa la IA de Anthropic');
    expect(warning.text()).not.toContain('Slack Connect');
    expect(wrapper.emitted('change')).toBeUndefined();

    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([['internalNotes', true]]);
    wrapper.unmount();
  });

  it.each(['internalNotes', 'escalationDialogue'])('says explicitly, for %s sent to Slackbot, that the question and the answer may happen in an external Slack Connect channel', async (kind) => {
    const wrapper = make('slackbot');
    await box(wrapper, kind).setValue(true);

    const text = wrapper.get('[data-part="mcp-content-warning"]').text();
    expect(text).toContain('La respuesta de Slackbot puede terminar en un canal de Slack.');
    expect(text).toContain('La pregunta y la respuesta pueden ocurrir en un canal external de Slack (Slack Connect) compartido con otra empresa');
    wrapper.unmount();
  });

  it('says a Slack channel, but no external one, for the public conversation sent to Slackbot', async () => {
    const wrapper = make('slackbot');
    await box(wrapper, 'conversation').setValue(true);

    const text = wrapper.get('[data-part="mcp-content-warning"]').text();
    expect(text).toContain('La respuesta de Slackbot puede terminar en un canal de Slack.');
    expect(text).not.toContain('Slack Connect');
    wrapper.unmount();
  });

  it('closes the warning on «Cancelar» without changing anything', async () => {
    const wrapper = make('claude');
    await box(wrapper, 'ticketData').setValue(true);
    await wrapper.get('[data-part="mcp-content-cancel"]').trigger('click');

    expect(wrapper.find('[data-part="mcp-content-warning"]').exists()).toBe(false);
    expect(box(wrapper, 'ticketData').element.checked).toBe(false);
    expect(wrapper.emitted('change')).toBeUndefined();
    wrapper.unmount();
  });

  it('turns a kind off at once, without a warning', async () => {
    const wrapper = make('claude', { ...OFF, conversation: true });
    await box(wrapper, 'conversation').setValue(false);

    expect(wrapper.find('[data-part="mcp-content-warning"]').exists()).toBe(false);
    expect(wrapper.emitted('change')).toEqual([['conversation', false]]);
    wrapper.unmount();
  });

  it('keeps the warning of one kind open when another kind is saved meanwhile', async () => {
    const wrapper = make('claude');
    await box(wrapper, 'internalNotes').setValue(true);

    await wrapper.setProps({ permissions: { ...OFF, ticketData: true } });
    expect(wrapper.get('[data-part="mcp-content-warning"]').attributes('data-kind')).toBe('internalNotes');

    await wrapper.setProps({ permissions: { ...OFF, ticketData: true, internalNotes: true } });
    expect(wrapper.find('[data-part="mcp-content-warning"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
