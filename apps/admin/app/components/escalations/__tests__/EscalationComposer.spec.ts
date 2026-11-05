// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ComposerKind, EscalationAction } from '../../../utils/escalations';
import EscalationComposer from '../EscalationComposer.vue';

type Send = (action: EscalationAction) => Promise<boolean>;

const composer = (modes: readonly ComposerKind[], options: { send?: Send; question?: string; busy?: boolean; escalationId?: string } = {}) => {
  const send = vi.fn<Send>(options.send ?? (() => Promise.resolve(true)));
  const wrapper = mount(EscalationComposer, {
    props: { modes, send, question: options.question, busy: options.busy ?? false, escalationId: options.escalationId },
    attachTo: document.body,
  });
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

  it('warns about a note while the answer is offered, even when the waiting question is not there to show', async () => {
    const { wrapper } = composer(['provide-information', 'note']);
    await wrapper.get('[data-part="add-note"]').setValue(true);
    expect(wrapper.get('[data-part="composer-unanswered"]').text()).toContain(es.escalations.composer.unanswered.text);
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

  it('keeps a draft under the kind it shows when an answer starts being offered, and sends it as that kind', async () => {
    const { wrapper, send } = composer(['note']);
    await textOf(wrapper).setValue('Una nota a medias');
    await wrapper.setProps({ modes: ['provide-information', 'note'] });
    expect(wrapper.get<HTMLInputElement>('[data-part="add-note"]').element.checked).toBe(true);
    expect(textOf(wrapper).element.value).toBe('Una nota a medias');
    expect(wrapper.get('[data-part="composer-unanswered"]').text()).toContain(es.escalations.composer.unanswered.text); // a note does not answer it, and says so
    await sendOf(wrapper).trigger('click');
    await flushPromises();
    expect(send).toHaveBeenCalledExactlyOnceWith({ kind: 'note', text: 'Una nota a medias' });
  });

  it('goes to the answer, the default that moved under it, once a kept note is sent', async () => {
    const { wrapper, send } = composer(['note']);
    await wrapper.get('[data-part="composer-text"] textarea').setValue('Una nota a medias');
    await wrapper.setProps({ modes: ['provide-information', 'note'] });
    await sendOf(wrapper).trigger('click');
    await flushPromises();
    expect(send).toHaveBeenCalledExactlyOnceWith({ kind: 'note', text: 'Una nota a medias' });
    expect(wrapper.get<HTMLInputElement>('[data-part="provide-information"]').element.checked).toBe(true);
  });

  it('goes to the answer once a kept note is cleared by hand', async () => {
    const { wrapper } = composer(['note']);
    const field = wrapper.get('[data-part="composer-text"] textarea');
    await field.setValue('Una nota a medias');
    await wrapper.setProps({ modes: ['provide-information', 'note'] });
    expect(wrapper.get<HTMLInputElement>('[data-part="add-note"]').element.checked).toBe(true);
    await field.setValue('');
    expect(wrapper.get<HTMLInputElement>('[data-part="provide-information"]').element.checked).toBe(true);
  });

  it('keeps a kind the agent chose after the default moved when they erase what they wrote', async () => {
    const { wrapper } = composer(['note']);
    const field = wrapper.get('[data-part="composer-text"] textarea');
    await field.setValue('Una nota a medias');
    await wrapper.setProps({ modes: ['provide-information', 'note'] });
    await wrapper.get('[data-part="provide-information"]').setValue(true);
    await wrapper.get('[data-part="add-note"]').setValue(true);
    await field.setValue('');
    expect(wrapper.get<HTMLInputElement>('[data-part="add-note"]').element.checked).toBe(true);
  });

  it('keeps a kind the agent chose when they erase what they wrote, since the default did not move', async () => {
    const { wrapper } = composer(['provide-information', 'note']);
    await wrapper.get('[data-part="add-note"]').setValue(true);
    const field = wrapper.get('[data-part="composer-text"] textarea');
    await field.setValue('x');
    await field.setValue('');
    expect(wrapper.get<HTMLInputElement>('[data-part="add-note"]').element.checked).toBe(true);
  });

  it('makes the answer the default when one starts being offered with nothing written', async () => {
    const { wrapper } = composer(['note']);
    await wrapper.setProps({ modes: ['provide-information', 'note'] });
    expect(wrapper.get<HTMLInputElement>('[data-part="provide-information"]').element.checked).toBe(true);
  });

  it('keeps the draft and shows the kind that is offered when the chosen one goes away, and sends that kind', async () => {
    const { wrapper, send } = composer(['provide-information', 'note']);
    await textOf(wrapper).setValue('La 4.2');
    await wrapper.setProps({ modes: ['note'] });
    expect(textOf(wrapper).element.value).toBe('La 4.2');
    expect(wrapper.get('[data-part="composer-text"] label').text()).toBe(es.escalations.composer.text.note);
    expect(sendOf(wrapper).text()).toBe(es.escalations.actions.note);
    await sendOf(wrapper).trigger('click');
    await flushPromises();
    expect(send).toHaveBeenCalledExactlyOnceWith({ kind: 'note', text: 'La 4.2' });
  });

  it('returns the focus to the field after a send from the button, which turns off', async () => {
    const { wrapper } = composer(['note']);
    await textOf(wrapper).setValue('Una nota');
    (sendOf(wrapper).element as HTMLButtonElement).focus();
    await sendOf(wrapper).trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(textOf(wrapper).element);
  });

  it('leaves the focus where the agent moved it while the text was on its way', async () => {
    let finish: (sent: boolean) => void = () => undefined;
    const { wrapper } = composer(['note'], { send: () => new Promise((resolve) => (finish = resolve)) });
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    await textOf(wrapper).setValue('Una nota');
    (sendOf(wrapper).element as HTMLButtonElement).focus();
    await sendOf(wrapper).trigger('click');
    elsewhere.focus();
    finish(true);
    await flushPromises();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('falls back to the default mode when the chosen one is no longer offered', async () => {
    const { wrapper } = composer(['note', 'request-information']);
    await wrapper.get('[data-part="request-information"]').setValue(true);
    await wrapper.setProps({ modes: ['note'] }); // the question was sent: the escalation now waits for the help desk
    expect(sendOf(wrapper).text()).toBe(es.escalations.actions.note);
  });
});

const offered = { id: 'r1', scope: 'PERSONAL', teamId: null, teamName: null, title: 'Avance', shortcut: 'avance', text: '', topicIds: [], usage: 'INTERNAL_ONLY', attachmentCount: 1, matchesTicketTopic: false };
const rendered = { cannedResponseId: 'r1', text: 'Seguimos revisando.', attachments: [], skipped: [{ fileName: 'log.txt', reason: 'COMPOSER_WITHOUT_FILES' }] };
const fetchReturning = (...values: unknown[]) => {
  const fetchMock = vi.fn();
  for (const value of values) fetchMock.mockResolvedValueOnce(value);
  (globalThis as Record<string, unknown>).$fetch = fetchMock;
  return fetchMock;
};

describe('the note of an escalation, with quick replies (ADR-0080 §7, §9)', () => {
  it('inserts the text of a quick reply offered for escalation notes, says its files were not added, and sends it as the note', async () => {
    const fetchMock = fetchReturning({ items: [offered] }, rendered);
    const { wrapper, send } = composer(['note', 'request-information'], { escalationId: 'e1' });
    await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=ESCALATION_NOTE&escalationId=e1');
    (document.querySelector('[role="option"]') as HTMLElement).click();
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses/r1/render', { method: 'POST', body: { composer: 'ESCALATION_NOTE', escalationId: 'e1' } });
    expect(textOf(wrapper).element.value).toBe('Seguimos revisando.');
    expect(wrapper.get('[data-part="quick-reply-skipped"]').text()).toContain('log.txt: las notas de la derivación no llevan archivos');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(send).toHaveBeenCalledWith({ kind: 'note', text: 'Seguimos revisando.' });
    expect(wrapper.find('[data-part="quick-reply-skipped"]').exists()).toBe(false); // said until the note went out
  });

  it('opens the picker with / and a shortcut typed in the note, its keys first and Ctrl+Enter still sending once it is closed', async () => {
    const fetchMock = fetchReturning({ items: [offered] });
    const { wrapper, send } = composer(['note'], { escalationId: 'e1' });
    const field = textOf(wrapper).element;
    expect(field.getAttribute('aria-autocomplete')).toBe('list');
    field.value = '/ava';
    field.setSelectionRange(4, 4);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=ESCALATION_NOTE&escalationId=e1&q=ava');
    expect(field.getAttribute('aria-controls')).toBe(document.querySelector('[role="listbox"]')?.id);
    await textOf(wrapper).trigger('keydown', { key: 'Escape' });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(field.getAttribute('aria-controls')).toBeNull();
    await textOf(wrapper).trigger('keydown', { key: 'Enter', ctrlKey: true });
    await flushPromises();
    expect(send).toHaveBeenCalledWith({ kind: 'note', text: '/ava' });
  });

  it('offers no quick replies for the question or the answer, nor without the escalation', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn();
    const { wrapper } = composer(['note', 'request-information'], { escalationId: 'e1' });
    expect(wrapper.find('[data-part="open-quick-replies"]').exists()).toBe(true);
    await wrapper.get('[data-part="request-information"]').setValue(true);
    expect(wrapper.find('[data-part="open-quick-replies"]').exists()).toBe(false);
    expect(textOf(wrapper).attributes('aria-autocomplete')).toBeUndefined();
    const answer = composer(['provide-information', 'note'], { escalationId: 'e1', question: '¿Qué versión?' }).wrapper;
    expect(answer.find('[data-part="open-quick-replies"]').exists()).toBe(false);
    const unbound = composer(['note']).wrapper;
    expect(unbound.find('[data-part="open-quick-replies"]').exists()).toBe(false);
  });

  it('forgets the picker and the skipped files when the agent leaves the note', async () => {
    fetchReturning({ items: [offered] }, rendered);
    const { wrapper } = composer(['note', 'request-information'], { escalationId: 'e1' });
    await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
    await flushPromises();
    (document.querySelector('[role="option"]') as HTMLElement).click();
    await flushPromises();
    expect(wrapper.find('[data-part="quick-reply-skipped"]').exists()).toBe(true);
    await wrapper.get('[data-part="request-information"]').setValue(true);
    await wrapper.get('[data-part="add-note"]').setValue(true);
    expect(wrapper.find('[data-part="quick-reply-skipped"]').exists()).toBe(false);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });
});
