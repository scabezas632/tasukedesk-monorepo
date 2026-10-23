// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import NoteComposer from '../NoteComposer.vue';

const make = (props: Record<string, unknown> = {}) => mount(NoteComposer, { props: { busy: false, ticketId: 't1', ...props }, attachTo: document.body });

describe('the internal note composer', () => {
  it('is named as an internal note and says it does not reach the customer', () => {
    const wrapper = make();
    expect(wrapper.get('label').text()).toBe('Nota interna · no sale al cliente');
    expect(wrapper.find('.composer__pin').text()).toBe(''); // the strip that pins it is blank
    wrapper.unmount();
  });

  it('cannot be sent empty or blank', async () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('textarea').setValue('   \n ');
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('sends the note, trimmed, when the button is pressed', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('  Pedir logs antes de escalar \n');
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Pedir logs antes de escalar', []]]);
    wrapper.unmount();
  });

  it('sends with Ctrl+Enter or Cmd+Enter, and Enter alone writes a new line', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('nota');
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('submit')).toBeUndefined();
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    await wrapper.get('textarea').setValue('otra nota'); // a different note: not the one already on its way
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', metaKey: true });
    expect(wrapper.emitted('submit')).toEqual([['nota', []], ['otra nota', []]]);
    wrapper.unmount();
  });

  it('keeps what was typed while it is being sent, and empties only when told the note was added', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('nota');
    await wrapper.setProps({ busy: true });
    expect(wrapper.get('[data-part="submit"]').attributes('aria-busy')).toBe('true');
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('nota');
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('');
    wrapper.unmount();
  });

  // F65: the text stays while the note is on its way, so every path that sends has to know the note is already being sent.
  it('does not send again while a note is being sent, by the button or the keyboard', async () => {
    const wrapper = make({ busy: true });
    await wrapper.get('textarea').setValue('nota');
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    wrapper.unmount();
  });

  it('does not send the same note twice with two quick Ctrl+Enter, before the parent has said it is busy', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('nota');
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toHaveLength(1);
    wrapper.unmount();
  });

  it('can send again once the attempt is over and failed (the text is still there), or when the text changes', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('nota');
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    await wrapper.setProps({ busy: true });
    await wrapper.setProps({ busy: false }); // refused: the note was not added and the text stays
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    expect(wrapper.emitted('submit')).toHaveLength(2);
    wrapper.unmount();
  });

  it('keeps to the 20,000 characters the API takes', () => {
    const wrapper = make();
    expect(wrapper.get('textarea').attributes('maxlength')).toBe('20000');
    wrapper.unmount();
  });

  // ADR-0080 §7: an internal note takes the files of a quick reply too, including those of an INTERNAL_ONLY one.
  it('inserts a quick reply offered for internal notes, with its files', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ id: 'r1', scope: 'TEAM', teamId: 'x', teamName: 'Facturación', title: 'Escalar', shortcut: null, text: '', topicIds: [], usage: 'INTERNAL_ONLY', attachmentCount: 1, matchesTicketTopic: false }] })
      .mockResolvedValueOnce({ cannedResponseId: 'r1', text: 'Revisar factura', attachments: [{ id: 'c1', fileName: 'log.txt', size: 3, scanStatus: 'NOT_SCANNED' }], skipped: [] });
    (globalThis as Record<string, unknown>).$fetch = fetchMock;
    const wrapper = make();
    await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=INTERNAL_NOTE&ticketId=t1');
    await wrapper.get('[role="option"]').trigger('click');
    await flushPromises();
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Revisar factura');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Revisar factura', ['c1']]]);
    expect(wrapper.find('[data-part="quick-reply-skipped"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
