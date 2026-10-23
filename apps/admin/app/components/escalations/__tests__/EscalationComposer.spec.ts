// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ComposerKind, EscalationAction } from '../../../utils/escalations';
import EscalationComposer from '../EscalationComposer.vue';

type Send = (action: EscalationAction) => Promise<boolean>;

const composer = (modes: readonly ComposerKind[], options: { send?: Send; question?: string; busy?: boolean } = {}) => {
  const send = vi.fn<Send>(options.send ?? (() => Promise.resolve(true)));
  const wrapper = mount(EscalationComposer, { props: { modes, send, question: options.question, busy: options.busy ?? false }, attachTo: document.body });
  return { wrapper, send };
};
const textOf = (wrapper: ReturnType<typeof composer>['wrapper']) => wrapper.get<HTMLTextAreaElement>('[data-part="composer-text"] textarea');
const sendOf = (wrapper: ReturnType<typeof composer>['wrapper']) => wrapper.get('[data-part="composer-send"]');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the composer of an escalation', () => {
  it('writes a note when a note is all the agent may write, with no choice to make', () => {
    const { wrapper } = composer(['note']);
    expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="composer-text"] label').text()).toBe(es.escalations.composer.text.note);
    expect(wrapper.text()).toContain(es.escalations.composer.hint.note);
    expect(sendOf(wrapper).text()).toBe(es.escalations.actions.note);
  });

  it('warns the help desk that a note does not answer the waiting question, and switches back to the answer in one click', async () => {
    const { wrapper } = composer(['provide-information', 'note'], { question: '¿Qué versión usa?' });
    expect(wrapper.find('[data-part="composer-unanswered"]').exists()).toBe(false); // answering: nothing to warn
    await wrapper.get('[data-part="add-note"]').setValue(true);
    const warning = wrapper.get('[data-part="composer-unanswered"]');
    expect(warning.attributes('role')).toBe('status');
    expect(warning.text()).toContain(es.escalations.composer.unanswered.text);
    await warning.get('button').trigger('click');
    expect(wrapper.get<HTMLInputElement>('[data-part="provide-information"]').element.checked).toBe(true);
    expect(wrapper.find('[data-part="composer-unanswered"]').exists()).toBe(false);
  });

  it('does not warn about a note when no question waits for the help desk', async () => {
    const { wrapper } = composer(['note', 'request-information']);
    expect(wrapper.find('[data-part="composer-unanswered"]').exists()).toBe(false);
    await wrapper.get('[data-part="request-information"]').setValue(true);
    expect(wrapper.find('[data-part="composer-unanswered"]').exists()).toBe(false);
  });

  it('lets the team it is at choose between a note, the default, and a question for the help desk', async () => {
    const { wrapper } = composer(['note', 'request-information']);
    const options = wrapper.findAll('[role="radiogroup"] input[type="radio"]');
    expect(options.map((option) => option.attributes('data-part'))).toEqual(['add-note', 'request-information']);
    expect(wrapper.get<HTMLInputElement>('[data-part="add-note"]').element.checked).toBe(true);
    await wrapper.get('[data-part="request-information"]').setValue(true);
    expect(sendOf(wrapper).text()).toBe(es.escalations.actions.requestInformation);
    expect(wrapper.text()).toContain(es.escalations.composer.hint.requestInformation); // it says the escalation waits and its SLA pauses
  });

  it('answers the waiting question by default for the help desk, without quoting it: the thread shows it', () => {
    const { wrapper } = composer(['provide-information', 'note'], { question: '¿Qué versión usa?' });
    expect(wrapper.get<HTMLInputElement>('[data-part="provide-information"]').element.checked).toBe(true);
    expect(wrapper.find('[data-part="composer-question"]').exists()).toBe(false);
    expect(sendOf(wrapper).text()).toBe(es.escalations.actions.provideInformation);
  });

  it('cannot send an empty or blank text', async () => {
    const { wrapper, send } = composer(['note']);
    expect(sendOf(wrapper).attributes('disabled')).toBeDefined();
    await textOf(wrapper).setValue('   \n ');
    expect(sendOf(wrapper).attributes('disabled')).toBeDefined();
    await wrapper.get('form').trigger('submit');
    await textOf(wrapper).trigger('keydown', { key: 'Enter', ctrlKey: true });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends the action of the chosen mode with the trimmed text, and clears it once it went through', async () => {
    const { wrapper, send } = composer(['note', 'request-information']);
    await wrapper.get('[data-part="request-information"]').setValue(true);
    await textOf(wrapper).setValue('  ¿Qué versión usa?  ');
    await sendOf(wrapper).trigger('click');
    await flushPromises();
    expect(send).toHaveBeenCalledWith({ kind: 'request-information', text: '¿Qué versión usa?' });
    expect(textOf(wrapper).element.value).toBe('');
  });

  it('keeps the text when the API refused it, so nothing written is lost', async () => {
    const { wrapper, send } = composer(['provide-information', 'note'], { send: () => Promise.resolve(false), question: '¿Qué versión?' });
    await textOf(wrapper).setValue('La 4.2');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(send).toHaveBeenCalledWith({ kind: 'provide-information', text: 'La 4.2' });
    expect(textOf(wrapper).element.value).toBe('La 4.2');
  });

  it('treats a send that failed outright as not sent: the text stays and the composer is ready again', async () => {
    const { wrapper } = composer(['note'], { send: () => Promise.reject(new Error('network')) });
    await textOf(wrapper).setValue('Revisando');
    await textOf(wrapper).trigger('keydown', { key: 'Enter', ctrlKey: true });
    await flushPromises();
    expect(textOf(wrapper).element.value).toBe('Revisando');
    expect(sendOf(wrapper).attributes('aria-busy')).toBeUndefined();
  });

  it('sends with Ctrl+Enter or Cmd+Enter, and a plain Enter is a new line', async () => {
    const { wrapper, send } = composer(['note']);
    await textOf(wrapper).setValue('Revisando');
    await textOf(wrapper).trigger('keydown', { key: 'Enter' });
    expect(send).not.toHaveBeenCalled();
    await textOf(wrapper).trigger('keydown', { key: 'Enter', metaKey: true });
    await flushPromises();
    expect(send).toHaveBeenCalledWith({ kind: 'note', text: 'Revisando' });
    await textOf(wrapper).setValue('Otra');
    await textOf(wrapper).trigger('keydown', { key: 'Enter', ctrlKey: true });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('shows the send button busy while the screen is busy, and sends nothing then', async () => {
    const { wrapper, send } = composer(['note'], { busy: true });
    await textOf(wrapper).setValue('Revisando');
    expect(sendOf(wrapper).attributes('aria-busy')).toBe('true');
    await wrapper.get('form').trigger('submit');
    expect(send).not.toHaveBeenCalled();
  });

  it('falls back to the default mode when the chosen one is no longer offered', async () => {
    const { wrapper } = composer(['note', 'request-information']);
    await wrapper.get('[data-part="request-information"]').setValue(true);
    await wrapper.setProps({ modes: ['note'] }); // the question was sent: the escalation now waits for the help desk
    expect(sendOf(wrapper).text()).toBe(es.escalations.actions.note);
  });
});
