// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import AiAssistantActions from '../AiAssistantActions.vue';

const make = (client: string, permissions: { reply?: boolean } = {}) => mount(AiAssistantActions, { props: { client, permissions, busy: false }, attachTo: document.body });
const box = (wrapper: ReturnType<typeof make>) => wrapper.get<HTMLInputElement>('[data-part="assistant-action-reply"] input[type="checkbox"]');

afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0153 §5, §8, S10: the action an enabled AI assistant may take, a block apart from the content permissions. Replying turns on only after its third-party notice. */
describe('the actions of an AI assistant', () => {
  it('shows «Acciones» with the reply permission off by default and its hint', () => {
    const wrapper = make('claude');
    expect(wrapper.get('[data-part="assistant-actions"] h3').text()).toBe('Acciones');
    expect(box(wrapper).element.checked).toBe(false);
    expect(wrapper.text()).toContain('Responder a los clientes');
    expect(wrapper.text()).toContain('La IA puede enviar respuestas a los clientes en nombre del agente. Cada respuesta espera 60 segundos antes de salir y se puede deshacer en el panel.');
    expect(wrapper.find('[data-part="mcp-reply-notice"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('describes the permission by its hint (UiCheckbox has no hint of its own, so the group that holds both points at it)', () => {
    const wrapper = make('claude');
    const hintId = wrapper.get('[data-part="assistant-action"]').attributes('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(wrapper.get(`#${hintId}`).text()).toContain('La IA puede enviar respuestas');
    wrapper.unmount();
  });

  it('shows nothing for Slackbot: it has no per-agent grant to carry the permission (D1)', () => {
    const wrapper = make('slackbot');
    expect(wrapper.find('[data-part="assistant-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('turns replying on only after the three-sentence notice, which names the provider, is accepted', async () => {
    const wrapper = make('claude');
    await box(wrapper).setValue(true);

    const notice = wrapper.get('[data-part="mcp-reply-notice"]');
    expect(notice.findAll('p').map((line) => line.text())).toEqual([
      'La IA de Anthropic puede escribir respuestas que llegan a los clientes en nombre del agente.',
      'Tasuke Desk no sabe si el agente leyó cada respuesta antes de que salga.',
      'Lo que la IA lee, incluidas las notas internas si tiene permiso para leerlas, puede terminar en una respuesta.',
    ]);
    expect(wrapper.emitted('change')).toBeUndefined();

    await wrapper.get('[data-part="mcp-reply-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([[true]]);
    wrapper.unmount();
  });

  it('keeps the notice open, with «Aceptar y habilitar» ready to try again, when the save is refused (the page reads back the same saved value)', async () => {
    const wrapper = make('claude');
    await box(wrapper).setValue(true);
    await wrapper.get('[data-part="mcp-reply-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([[true]]);

    await wrapper.setProps({ permissions: { reply: false } });

    expect(wrapper.find('[data-part="mcp-reply-notice"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="mcp-reply-accept"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-part="mcp-reply-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([[true], [true]]);
    wrapper.unmount();
  });

  it('ends the confirmation once the page reads back replying on after an accepted save: the notice stays, its buttons go', async () => {
    const wrapper = make('claude');
    await box(wrapper).setValue(true);
    await wrapper.get('[data-part="mcp-reply-accept"]').trigger('click');

    await wrapper.setProps({ permissions: { reply: true } });

    expect(wrapper.find('[data-part="mcp-reply-notice"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="mcp-reply-accept"]').exists()).toBe(false);
    expect(box(wrapper).element.checked).toBe(true);
    wrapper.unmount();
  });

  it('closes the notice on «Cancelar» without changing anything', async () => {
    const wrapper = make('claude');
    await box(wrapper).setValue(true);
    await wrapper.get('[data-part="mcp-reply-cancel"]').trigger('click');

    expect(wrapper.find('[data-part="mcp-reply-notice"]').exists()).toBe(false);
    expect(box(wrapper).element.checked).toBe(false);
    expect(wrapper.emitted('change')).toBeUndefined();
    wrapper.unmount();
  });

  it('keeps the notice on screen while replying is on, with no buttons to accept again', () => {
    const wrapper = make('claude', { reply: true });
    expect(box(wrapper).element.checked).toBe(true);
    expect(wrapper.get('[data-part="mcp-reply-notice"]').text()).toContain('La IA de Anthropic puede escribir respuestas');
    expect(wrapper.find('[data-part="mcp-reply-accept"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('turns replying off at once, without a notice (cutting what leaves never asks)', async () => {
    const wrapper = make('claude', { reply: true });
    await box(wrapper).setValue(false);
    expect(wrapper.emitted('change')).toEqual([[false]]);
    wrapper.unmount();
  });
});
