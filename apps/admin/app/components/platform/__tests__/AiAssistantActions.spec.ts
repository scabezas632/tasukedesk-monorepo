// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import AiAssistantActions from '../AiAssistantActions.vue';

const make = (client: string, permissions: Record<string, boolean> = {}) => mount(AiAssistantActions, { props: { client, permissions, busy: false }, attachTo: document.body });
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
    expect(wrapper.emitted('change')).toEqual([['reply', true]]);
    wrapper.unmount();
  });

  it('keeps the notice open, with «Aceptar y habilitar» ready to try again, when the save is refused (the page reads back the same saved value)', async () => {
    const wrapper = make('claude');
    await box(wrapper).setValue(true);
    await wrapper.get('[data-part="mcp-reply-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([['reply', true]]);

    await wrapper.setProps({ permissions: { reply: false } });

    expect(wrapper.find('[data-part="mcp-reply-notice"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="mcp-reply-accept"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-part="mcp-reply-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([['reply', true], ['reply', true]]);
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
    expect(wrapper.emitted('change')).toEqual([['reply', false]]);
    wrapper.unmount();
  });
});

const GROUPS = [
  { action: 'editTicket', part: 'edit-ticket', label: 'Editar los tickets', notice: 'La IA de Anthropic puede cambiar el estado, el tema, el asignado, la prioridad, las etiquetas y los campos de los tickets en nombre del agente.' },
  { action: 'internalNote', part: 'internal-note', label: 'Agregar notas internas', notice: 'La IA de Anthropic puede agregar notas internas a los tickets en nombre del agente.' },
  { action: 'escalate', part: 'escalate', label: 'Derivar a otros equipos', notice: 'La IA de Anthropic puede derivar tickets a otros equipos en nombre del agente.' },
  { action: 'linearIssue', part: 'linear-issue', label: 'Crear el issue de Linear', notice: 'La IA de Anthropic puede crear el issue de Linear de un ticket en nombre del agente.' },
] as const;
const groupBox = (wrapper: ReturnType<typeof make>, part: string) => wrapper.get<HTMLInputElement>(`[data-part="assistant-action-${part}"] input[type="checkbox"]`);

/** ADR-0156 §8, §12: the four groups of actions, each with its own permission, hint and third-party notice, off until accepted. */
describe('the action groups of an AI assistant (ADR-0156)', () => {
  it('shows the four groups after replying, each off by default and described by its hint', () => {
    const wrapper = make('claude');
    for (const { part, label } of GROUPS) {
      expect(wrapper.text()).toContain(label);
      expect(groupBox(wrapper, part).element.checked).toBe(false);
      expect(wrapper.find(`[data-part="mcp-${part}-notice"]`).exists()).toBe(false);
    }
    expect(wrapper.findAll('[data-part="assistant-action"]')).toHaveLength(5);
    expect(wrapper.text()).toContain('La IA puede derivar tickets a otros equipos en nombre del agente, con el motivo y el resumen que escriba.');
    wrapper.unmount();
  });

  it('keeps the notice of one action open when another action is saved, and closes only the saved one', async () => {
    const wrapper = make('claude');
    await groupBox(wrapper, 'edit-ticket').setValue(true);
    await groupBox(wrapper, 'escalate').setValue(true);
    expect(wrapper.find('[data-part="mcp-edit-ticket-notice"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="mcp-escalate-notice"]').exists()).toBe(true);

    await wrapper.get('[data-part="mcp-escalate-accept"]').trigger('click');
    await wrapper.setProps({ permissions: { escalate: true } });

    // The saved action keeps its notice, no longer asking to confirm; the other one is still waiting for its confirmation.
    expect(wrapper.find('[data-part="mcp-escalate-accept"]').exists()).toBe(false);
    expect(groupBox(wrapper, 'escalate').element.checked).toBe(true);
    expect(wrapper.find('[data-part="mcp-edit-ticket-accept"]').exists()).toBe(true);
    expect(groupBox(wrapper, 'edit-ticket').element.checked).toBe(true);
    await wrapper.get('[data-part="mcp-edit-ticket-accept"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([['escalate', true], ['editTicket', true]]);
    wrapper.unmount();
  });

  it.each(GROUPS)('turns $action on only after its notice, which names the provider, is accepted; nothing of the other actions changes', async ({ action, part, notice }) => {
    const wrapper = make('claude');
    await groupBox(wrapper, part).setValue(true);

    const lines = wrapper.get(`[data-part="mcp-${part}-notice"]`).findAll('p').map((line) => line.text());
    expect(lines[0]).toBe(notice);
    expect(lines[1]).toMatch(/^Tasuke Desk no sabe si el agente revisó cada /);
    expect(lines[2]).toContain('incluido el texto que escribió el cliente');
    expect(wrapper.find('[data-part="mcp-reply-notice"]').exists()).toBe(false);
    expect(wrapper.emitted('change')).toBeUndefined();

    await wrapper.get(`[data-part="mcp-${part}-accept"]`).trigger('click');
    expect(wrapper.emitted('change')).toEqual([[action, true]]);
    wrapper.unmount();
  });

  it('adds to the notice of editing that resolving a ticket can send the survey and the notices of the rules', async () => {
    const wrapper = make('claude');
    await groupBox(wrapper, 'edit-ticket').setValue(true);
    expect(wrapper.get('[data-part="mcp-edit-ticket-notice"]').findAll('p').map((line) => line.text())).toHaveLength(4);
    expect(wrapper.get('[data-part="mcp-edit-ticket-notice"]').text()).toContain('Resolver un ticket puede enviar la encuesta de satisfacción y los avisos de las reglas del producto.');
    await groupBox(wrapper, 'escalate').setValue(true);
    expect(wrapper.get('[data-part="mcp-escalate-notice"]').findAll('p')).toHaveLength(3);
    wrapper.unmount();
  });

  it('keeps the standing notice of each group that is on, with no buttons, and turns one off at once without a notice', async () => {
    const wrapper = make('claude', { editTicket: true, linearIssue: true });
    expect(groupBox(wrapper, 'edit-ticket').element.checked).toBe(true);
    expect(groupBox(wrapper, 'linear-issue').element.checked).toBe(true);
    expect(groupBox(wrapper, 'escalate').element.checked).toBe(false);
    expect(wrapper.find('[data-part="mcp-edit-ticket-accept"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="mcp-linear-issue-notice"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="mcp-reply-notice"]').exists()).toBe(false);

    await groupBox(wrapper, 'linear-issue').setValue(false);
    expect(wrapper.emitted('change')).toEqual([['linearIssue', false]]);
    wrapper.unmount();
  });

  it('closes the notice of a group on «Cancelar» without changing anything', async () => {
    const wrapper = make('claude');
    await groupBox(wrapper, 'internal-note').setValue(true);
    await wrapper.get('[data-part="mcp-internal-note-cancel"]').trigger('click');
    expect(wrapper.find('[data-part="mcp-internal-note-notice"]').exists()).toBe(false);
    expect(groupBox(wrapper, 'internal-note').element.checked).toBe(false);
    expect(wrapper.emitted('change')).toBeUndefined();
    wrapper.unmount();
  });

  it('shows none of them for Slackbot (ADR-0156 §9)', () => {
    const wrapper = make('slackbot', { editTicket: true });
    expect(wrapper.find('[data-part="assistant-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
