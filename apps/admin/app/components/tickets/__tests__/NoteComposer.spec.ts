// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import AttachmentPicker from '../AttachmentPicker.vue';
import NoteComposer from '../NoteComposer.vue';
import { editorOf, fieldOf, press, textOf, write } from './editor-helpers';

const make = (props: Record<string, unknown> = {}) => mount(NoteComposer, { props: { busy: false, ticketId: 't1', ...props }, attachTo: document.body });

describe('the internal note composer', () => {
  it('is named as an internal note and says it does not reach the customer', async () => {
    const wrapper = make();
    await flushPromises();
    const label = wrapper.get('[data-part="composer-label"]');
    expect(label.text()).toBe('Nota interna · no sale al cliente');
    expect(fieldOf(wrapper).attributes('aria-labelledby')).toBe(label.attributes('id'));
    expect(wrapper.find('.composer__pin').text()).toBe(''); // the strip that pins it is blank
    wrapper.unmount();
  });

  // ADR-0087 §4, §10: the visual editor replaces the plain text area.
  it('is written in the visual editor, not in a plain text area', async () => {
    const wrapper = make();
    await flushPromises();
    expect(wrapper.find('textarea').exists()).toBe(false);
    expect(wrapper.find('[role="toolbar"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('sends from the end of the editor bar, says Ctrl+Enter under the frame and offers the quick replies beside its label', async () => {
    const wrapper = make();
    await flushPromises();
    expect(wrapper.get('[role="toolbar"]').find('[data-part="submit"]').exists()).toBe(true);
    const frame = wrapper.get('[data-part="rich-frame"]').element;
    const hint = wrapper.get('[data-part="composer-hint"]').element;
    expect(frame.contains(hint)).toBe(false);
    expect(frame.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const head = wrapper.get('[data-part="composer-head"]');
    expect(head.find('[data-part="composer-label"]').exists()).toBe(true);
    expect(head.get('[data-part="open-quick-replies"]').text()).toBe('Respuestas rápidas · /');
    wrapper.unmount();
  });

  it('shows the files of the draft as chips inside the editor frame above the bar, attached from the bar', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: 'a1', filename: 'factura.pdf', contentType: 'application/pdf', size: 3, scanStatus: 'NOT_SCANNED' });
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const wrapper = make();
    await flushPromises();
    await wrapper.get('[data-tool="file"]').trigger('click');
    expect(click.mock.contexts).toEqual([wrapper.get('[data-part="attachment-input"]').element]);
    click.mockRestore();
    const input = wrapper.get('[data-part="attachment-input"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['pdf'], 'factura.pdf')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    const frame = wrapper.get('[data-part="rich-frame"]').element;
    const chip = wrapper.get('[data-part="attachment-item"]').element;
    expect(frame.contains(chip)).toBe(true);
    expect(chip.compareDocumentPosition(wrapper.get('[role="toolbar"]').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(wrapper.find('[data-part="attach"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('cannot be sent empty or blank', async () => {
    const wrapper = make();
    await flushPromises();
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await write(wrapper, '   \n ');
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('sends the note as the markdown of the subset when the button is pressed', async () => {
    const wrapper = make();
    await flushPromises();
    editorOf(wrapper).commands.setContent('<p>  Pedir <strong>logs</strong> antes de escalar </p>', { emitUpdate: true });
    await flushPromises();
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Pedir **logs** antes de escalar', []]]);
    wrapper.unmount();
  });

  it('sends with Ctrl+Enter or Cmd+Enter, and Enter alone writes a new line', async () => {
    const wrapper = make();
    await write(wrapper, 'nota');
    await press(wrapper, 'Enter');
    expect(wrapper.emitted('submit')).toBeUndefined();
    await press(wrapper, 'Enter', { ctrlKey: true });
    await write(wrapper, 'otra nota'); // a different note: not the one already on its way
    await press(wrapper, 'Enter', { metaKey: true });
    expect(wrapper.emitted('submit')).toEqual([['nota', []], ['otra nota', []]]);
    wrapper.unmount();
  });

  it('keeps what was typed while it is being sent, and empties only when told the note was added', async () => {
    const wrapper = make();
    await write(wrapper, 'nota');
    await wrapper.setProps({ busy: true });
    expect(wrapper.get('[data-part="submit"]').attributes('aria-busy')).toBe('true');
    expect(textOf(wrapper)).toBe('nota');
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect(textOf(wrapper)).toBe('');
    wrapper.unmount();
  });

  // F65: the text stays while the note is on its way, so every path that sends has to know the note is already being sent.
  it('does not send again while a note is being sent, by the button or the keyboard', async () => {
    const wrapper = make({ busy: true });
    await write(wrapper, 'nota');
    await press(wrapper, 'Enter', { ctrlKey: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    wrapper.unmount();
  });

  it('does not send the same note twice with two quick Ctrl+Enter, before the parent has said it is busy', async () => {
    const wrapper = make();
    await write(wrapper, 'nota');
    await press(wrapper, 'Enter', { ctrlKey: true });
    await press(wrapper, 'Enter', { ctrlKey: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toHaveLength(1);
    wrapper.unmount();
  });

  it('can send again once the attempt is over and failed (the text is still there), or when the text changes', async () => {
    const wrapper = make();
    await write(wrapper, 'nota');
    await press(wrapper, 'Enter', { ctrlKey: true });
    await wrapper.setProps({ busy: true });
    await wrapper.setProps({ busy: false }); // refused: the note was not added and the text stays
    await press(wrapper, 'Enter', { ctrlKey: true });
    expect(wrapper.emitted('submit')).toHaveLength(2);
    wrapper.unmount();
  });

  // ADR-0087 §1: the limit is on the stored markdown, 25,000 characters, and the counter shows that same number.
  it('counts the markdown against the 25,000 characters the API takes, and does not send over it', async () => {
    const wrapper = make();
    await write(wrapper, 'nota');
    expect(wrapper.get('[data-part="markdown-counter"]').text()).toBe('4 de 25.000 caracteres con formato');
    await write(wrapper, 'x'.repeat(25_001));
    expect(wrapper.get('[data-part="markdown-counter"]').text()).toBe('El mensaje pasa de 25.000 caracteres con su formato: acórtalo para enviarlo.');
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await press(wrapper, 'Enter', { ctrlKey: true });
    expect(wrapper.emitted('submit')).toBeUndefined();
    wrapper.unmount();
  });

  it.each([
    ['CLEAN', true],
    ['UNSCANNABLE', false],
  ] as const)('draws an image of the note whose scan said %s: %s (ADR-0193 §4)', async (scanStatus, drawn) => {
    const image = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: image, filename: 'captura.png', contentType: 'image/png', size: 3, scanStatus });
    const wrapper = make();
    await flushPromises();
    const picker = wrapper.findComponent(AttachmentPicker).vm as unknown as { upload: (file: File) => Promise<unknown> };
    await picker.upload(new File(['png'], 'captura.png', { type: 'image/png' }));
    editorOf(wrapper).commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'attachmentImage', attrs: { attachmentId: image, alt: 'captura' } }] }] });
    await flushPromises();
    expect(fieldOf(wrapper).find('img[data-attachment-id]').exists()).toBe(drawn);
    wrapper.unmount();
  });

  // ADR-0080 §7: an internal note takes the files of a quick reply too, including those of an INTERNAL_ONLY one.
  it('inserts a quick reply offered for internal notes, with its files and its formatting', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ id: 'r1', scope: 'TEAM', teamId: 'x', teamName: 'Facturación', title: 'Escalar', shortcut: null, text: '', topicIds: [], usage: 'INTERNAL_ONLY', attachmentCount: 1, matchesTicketTopic: false }] })
      .mockResolvedValueOnce({ cannedResponseId: 'r1', text: 'Revisar **factura**', attachments: [{ id: 'c1', fileName: 'log.txt', size: 3, scanStatus: 'NOT_SCANNED' }], skipped: [] });
    (globalThis as Record<string, unknown>).$fetch = fetchMock;
    const wrapper = make();
    await flushPromises();
    await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=INTERNAL_NOTE&ticketId=t1');
    await wrapper.get('[role="option"]').trigger('click');
    await flushPromises();
    expect(fieldOf(wrapper).get('strong').text()).toBe('factura');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Revisar **factura**', ['c1']]]);
    expect(wrapper.find('[data-part="quick-reply-skipped"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
