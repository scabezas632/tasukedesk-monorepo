// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import ReplyComposer from '../ReplyComposer.vue';
import { editorOf, fieldOf, press, textOf, write } from './editor-helpers';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const FILE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';

type RestoredFile = { id: string; filename: string | null; contentType: string; size: number; scanStatus: 'NOT_SCANNED' | 'CLEAN'; expiredAt: null };
type Restore = (text: string, format: 'PLAIN' | 'MARKDOWN', attachments?: readonly RestoredFile[], cc?: { add?: string[]; remove?: string[] }, includeConversation?: boolean) => Promise<void> | void;
const pasteImage = (wrapper: ReturnType<typeof mount>): void => {
  const editor = editorOf(wrapper);
  const event = { clipboardData: { files: [new File(['png'], 'captura.png', { type: 'image/png' })], getData: () => '' }, preventDefault: vi.fn() } as unknown as ClipboardEvent;
  editor.view.someProp('handlePaste', (handler) => handler(editor.view, event, editor.state.doc.slice(0, 0)));
};

describe('the reply composer (ADR-0008)', () => {
  it('says the customer will read it, and is not drawn as an internal note', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    const label = wrapper.get('[data-part="reply-label"]');
    expect(label.text()).toBe('Responder al cliente · lo verá el cliente');
    expect(fieldOf(wrapper).attributes('aria-labelledby')).toBe(label.attributes('id'));
    expect(wrapper.classes()).not.toContain('composer');
  });

  // ADR-0087 §4, §10: the visual editor replaces the plain text area.
  it('is written in the visual editor, not in a plain text area', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    expect(wrapper.find('textarea').exists()).toBe(false);
    expect(wrapper.find('[role="toolbar"]').exists()).toBe(true);
  });

  it('sends from the end of the editor bar, says Ctrl+Enter under the frame and offers the quick replies beside its label', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('[role="toolbar"]').find('[data-part="send-reply"]').exists()).toBe(true);
    const frame = wrapper.get('[data-part="rich-frame"]').element;
    const hint = wrapper.get('[data-part="reply-hint"]').element;
    expect(frame.contains(hint)).toBe(false);
    expect(frame.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const head = wrapper.get('[data-part="reply-head"]');
    expect(head.find('[data-part="reply-label"]').exists()).toBe(true);
    expect(head.get('[data-part="open-quick-replies"]').text()).toBe('Respuestas rápidas · /');
    wrapper.unmount();
  });

  // The bar keeps its room: a short «Enviar» with a plane, still named «Enviar respuesta» (its visible word first, WCAG 2.5.3).
  it('sends with a short «Enviar» and a plane, still named «Enviar respuesta»', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    const send = wrapper.get('[data-part="send-reply"]');
    expect(send.text()).toBe('Enviar');
    expect(send.attributes('aria-label')).toBe('Enviar respuesta');
    expect(send.get('svg').attributes('aria-hidden')).toBe('true');
  });

  it('shows the files of the draft as chips inside the editor frame above the bar, attached from the bar', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: 'a1', filename: 'factura.pdf', contentType: 'application/pdf', size: 3, scanStatus: 'NOT_SCANNED' });
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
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

  it('takes files dropped on the editor frame of an empty draft as files of the reply', async () => {
    const fetch = vi.fn().mockResolvedValue({ id: 'a1', filename: 'factura.pdf', contentType: 'application/pdf', size: 3, scanStatus: 'NOT_SCANNED' });
    (globalThis as Record<string, unknown>).$fetch = fetch;
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-part="attachment-item"]').exists()).toBe(false);
    await wrapper.get('[role="toolbar"]').trigger('drop', { dataTransfer: { types: ['Files'], files: [new File(['pdf'], 'factura.pdf')] } });
    await flushPromises();
    expect(fetch).toHaveBeenCalledOnce();
    expect(wrapper.get('[data-part="attachment-item"]').attributes('data-state')).toBe('ready');
    wrapper.unmount();
  });

  it('disables the attach tool once the draft holds the most files a message carries, and says why', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
    await flushPromises();
    const picker = wrapper.findComponent({ name: 'AttachmentPicker' }).vm as unknown as { seed: (copies: { id: string; fileName: string; size: number; scanStatus: string }[]) => void };
    picker.seed(Array.from({ length: 10 }, (_, index) => ({ id: `c${String(index)}`, fileName: `f${String(index)}.pdf`, size: 1, scanStatus: 'CLEAN' })));
    await flushPromises();
    const tool = wrapper.find('[data-tool="file"]').exists() ? wrapper.get('[data-tool="file"]') : undefined;
    expect(tool?.attributes('disabled')).toBeDefined();
    expect(tool?.attributes('title')).toBe('Un mensaje lleva como máximo 10 archivos.');
    wrapper.unmount();
  });

  // ADR-0061 §8: the warning never blocks the reply, and never shows the address.
  it('warns that an earlier e-mail to the contact bounced, with the reason and the date, and still sends', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', addressBounce: { bouncedAt: '2026-10-07T15:00:00.000Z', code: 'MAILBOX_FULL' } } });
    expect(wrapper.get('[data-part="address-bounced"]').text()).toMatch(/^Un correo anterior a este contacto rebotó \(la casilla del cliente está llena, .*2026\)/);
    await write(wrapper, 'Hola Jane');
    expect(wrapper.get('[data-part="send-reply"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola Jane', [], false]]);
    expect(mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } }).find('[data-part="address-bounced"]').exists()).toBe(false);
  });

  it('sends the text once, as the markdown of the subset', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    editorOf(wrapper).commands.setContent('<p>  Hola <em>Jane</em>  </p><ul><li>uno</li></ul>', { emitUpdate: true });
    await flushPromises();
    await wrapper.get('form').trigger('submit');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola *Jane*\n\n- uno', [], false]]);
  });

  // ADR-0087 §4: the undo window does not change; an undone reply comes back as content, a PLAIN one (written before) as its literal text.
  it('takes an undone MARKDOWN reply back with its formatting, and a PLAIN one as literal text', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    const restore = (wrapper.vm as unknown as { restore: Restore }).restore;
    await restore('Texto **deshecho**', 'MARKDOWN');
    await flushPromises();
    expect(fieldOf(wrapper).get('strong').text()).toBe('deshecho');
    await restore('**no** es negrita', 'PLAIN');
    await flushPromises();
    expect(textOf(wrapper)).toBe('**no** es negrita');
    expect(fieldOf(wrapper).find('strong').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['\\*\\*no\\*\\* es negrita', [], false]]);
  });

  it('takes back as their words the files of an undone reply that did not come back with it', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    await (wrapper.vm as unknown as { restore: Restore }).restore(`Mirá ![la captura](attachment:${IMAGE}) y [log.txt](attachment:${FILE})`, 'MARKDOWN');
    await flushPromises();
    expect(textOf(wrapper)).toBe('Mirá la captura y log.txt');
    expect(fieldOf(wrapper).find('img').exists()).toBe(false);
  });

  it('takes an undone reply back with its files, pending again: its images stay images and its file references stay files, and they are sent again', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    const files: RestoredFile[] = [
      { id: IMAGE, filename: 'captura.png', contentType: 'image/png', size: 3, scanStatus: 'CLEAN', expiredAt: null },
      { id: FILE, filename: 'log.txt', contentType: 'text/plain', size: 5, scanStatus: 'NOT_SCANNED', expiredAt: null },
    ];
    await (wrapper.vm as unknown as { restore: Restore }).restore(`Mirá ![la captura](attachment:${IMAGE}) y [log.txt](attachment:${FILE})`, 'MARKDOWN', files);
    await flushPromises();
    expect(fieldOf(wrapper).get('img').attributes('src')).toBe(`/api/tickets/t1/attachments/${IMAGE}?disposition=inline`);
    expect(textOf(wrapper)).toContain('log.txt');
    expect(wrapper.findAll('[data-part="attachment-item"]').map((item) => item.text())).toEqual([expect.stringContaining('captura.png'), expect.stringContaining('log.txt')]);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([[`Mirá ![la captura](attachment:${IMAGE}) y [log.txt](attachment:${FILE})`, [IMAGE, FILE], false]]);
  });

  // ADR-0087 §4: an image pasted in the text is uploaded as a pending file of the reply and shown where it fell; the reply sends both.
  it('uploads a pasted image as a file of the reply and sends it with its place in the text', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: IMAGE, filename: 'captura.png', contentType: 'image/png', size: 3, scanStatus: 'CLEAN' });
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
    await write(wrapper, 'Mirá');
    editorOf(wrapper).commands.insertContent(' ');
    pasteImage(wrapper);
    await flushPromises();
    expect(fieldOf(wrapper).get('img').attributes('src')).toBe(`/api/tickets/t1/attachments/${IMAGE}?disposition=inline`);
    expect(wrapper.get('[data-part="attachments"]').text()).toContain('captura.png');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([[`Mirá ![captura](attachment:${IMAGE})`, [IMAGE], false]]);
    wrapper.unmount();
  });

  it('names a pasted image the antivirus could not check instead of drawing it, and still sends it (ADR-0193 §4)', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: IMAGE, filename: 'captura.png', contentType: 'image/png', size: 3, scanStatus: 'UNSCANNABLE' });
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
    await write(wrapper, 'Mirá');
    editorOf(wrapper).commands.insertContent(' ');
    pasteImage(wrapper);
    await flushPromises();
    expect(fieldOf(wrapper).find('img[data-attachment-id]').exists()).toBe(false);
    expect(fieldOf(wrapper).get('[data-kind="image"]').text()).toContain('captura');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([[`Mirá ![captura](attachment:${IMAGE})`, [IMAGE], false]]);
    wrapper.unmount();
  });

  it('takes a file out of the text when the agent removes it from the reply', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: IMAGE, filename: 'captura.png', contentType: 'image/png', size: 3, scanStatus: 'CLEAN' });
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
    await write(wrapper, 'Mirá');
    editorOf(wrapper).commands.insertContent(' ');
    pasteImage(wrapper);
    await flushPromises();
    await wrapper.get('[data-part="attachment-item"] button').trigger('click');
    await flushPromises();
    expect(fieldOf(wrapper).find('img').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Mirá', [], false]]);
    wrapper.unmount();
  });

  it('cannot be written in while the mailbox is read-only', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', locked: true } });
    await flushPromises();
    expect(fieldOf(wrapper).attributes()).toMatchObject({ contenteditable: 'false', 'aria-disabled': 'true' });
  });

  it('sends a reply that only carries a file (ADR-0049 §7), once the file arrived', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: 'a1', filename: 'factura.pdf', contentType: 'application/pdf', size: 3, scanStatus: 'NOT_SCANNED' });
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    const input = wrapper.get('[data-part="attachment-input"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['pdf'], 'factura.pdf')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.get('[data-part="send-reply"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['', ['a1'], false]]);
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect(wrapper.findAll('[data-part="attachment-item"]')).toHaveLength(0);
  });

  it('does not send an empty reply', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await flushPromises();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
  });

  // ADR-0058 §3: while the ticket has open escalations a delivered reply does not pause the customer's clock by its status, so the agent marks the reply that waits for the customer.
  it('offers «Esperar respuesta del cliente» only while the ticket has open escalations, and says what it does', () => {
    expect(mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } }).find('[data-part="await-customer-reply"]').exists()).toBe(false);
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    const mark = wrapper.get('[data-part="await-customer-reply"]');
    expect(mark.get('label').text()).toBe('Esperar respuesta del cliente');
    const box = mark.get('input[type="checkbox"]');
    expect((box.element as HTMLInputElement).checked).toBe(false);
    const hint = wrapper.get(`#${box.attributes('aria-describedby') ?? 'none'}`);
    expect(hint.text()).toBe('El reloj del SLA se pausa desde que la respuesta se entrega hasta que el cliente vuelva a escribir.');
  });

  it('sends the mark only when it is checked, and starts the next reply without it', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    await write(wrapper, 'Seguimos revisando');
    await wrapper.get('form').trigger('submit');
    await wrapper.setProps({ busy: true });
    await wrapper.setProps({ busy: false });
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(true);
    await write(wrapper, '¿Puedes enviarnos una captura?');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Seguimos revisando', [], false], ['¿Puedes enviarnos una captura?', [], true]]);
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect((wrapper.get('[data-part="await-customer-reply"] input').element as HTMLInputElement).checked).toBe(false);
  });

  it('never sends the mark once the escalations are closed, even if it was checked', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(true);
    await wrapper.setProps({ offerAwaitMark: false });
    await write(wrapper, 'Hola');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola', [], false]]);
  });

  // R3-001: when the API refuses the mark (REPLY_MARK_NOT_APPLICABLE, the escalation was closed meanwhile), the agent unchecks it and sends the same text again.
  it('sends again without the mark once it is unchecked after a refusal', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    await write(wrapper, '¿Nos envías una captura?');
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(true);
    await wrapper.get('form').trigger('submit');
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(false);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['¿Nos envías una captura?', [], true], ['¿Nos envías una captura?', [], false]]);
  });

  describe('with quick replies (ADR-0080 §6, §7)', () => {
    const offered = { id: 'r1', scope: 'PRODUCT', teamId: null, teamName: null, title: 'Reembolso', shortcut: 'reembolso', text: '', topicIds: [], usage: 'ANY', attachmentCount: 1, matchesTicketTopic: false };
    const rendered = {
      cannedResponseId: 'r1',
      text: 'Te devolvemos el dinero.',
      attachments: [{ id: 'c1', fileName: 'guia.pdf', size: 3, scanStatus: 'CLEAN' }],
      skipped: [{ fileName: 'virus.pdf', reason: 'INFECTED' }],
    };
    const type = write;

    it('refuses before sending a copy that would take the reply over its 18 MB, and sends the others', async () => {
      const MIB = 1024 * 1024;
      const heavy = {
        ...rendered,
        attachments: [
          { id: 'c1', fileName: 'guia.pdf', size: 10 * MIB, scanStatus: 'CLEAN' },
          { id: 'c2', fileName: 'manual.pdf', size: 9 * MIB, scanStatus: 'CLEAN' },
        ],
        skipped: [],
      };
      (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValueOnce({ items: [offered] }).mockResolvedValueOnce(heavy);
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'Hola');
      await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
      await flushPromises();
      await wrapper.get('[role="option"]').trigger('click');
      await flushPromises();
      expect(wrapper.get('[data-part="attachments"] [data-state="failed"]').text()).toContain('manual.pdf');
      expect(wrapper.get('[data-part="attachments"] [role="alert"]').text()).toContain('18 MB');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')?.[0]?.[1]).toEqual(['c1']);
      wrapper.unmount();
    });

    it('inserts the chosen reply at the caret, with its files in the draft, and sends them with the reply', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce({ items: [offered] }).mockResolvedValueOnce(rendered);
      (globalThis as Record<string, unknown>).$fetch = fetchMock;
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'Hola Jane. Gracias', 10);
      await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
      await flushPromises();
      expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t1');
      await wrapper.get('[role="option"]').trigger('click');
      await flushPromises();
      expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses/r1/render', { method: 'POST', body: { composer: 'CUSTOMER_REPLY', ticketId: 't1' } });
      expect(textOf(wrapper)).toBe('Hola Jane.Te devolvemos el dinero. Gracias');
      expect(editorOf(wrapper).state.selection.from).toBe(1 + 34);
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      expect(wrapper.get('[data-part="attachments"]').text()).toContain('guia.pdf');
      expect(wrapper.get('[data-part="quick-reply-skipped"]').text()).toContain('virus.pdf: el antivirus lo bloqueó');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')).toEqual([['Hola Jane.Te devolvemos el dinero. Gracias', ['c1'], false]]);
      (wrapper.vm as unknown as { clear: () => void }).clear();
      await nextTick();
      expect(wrapper.find('[data-part="quick-reply-skipped"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('opens the picker with / and the shortcut at the start of a word, and puts the text in its place with Enter', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce({ items: [offered] }).mockResolvedValueOnce(rendered);
      (globalThis as Record<string, unknown>).$fetch = fetchMock;
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'Hola /reem');
      expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t1&q=reem');
      const field = fieldOf(wrapper);
      expect(field.attributes('aria-controls')).toBe(wrapper.get('[role="listbox"]').attributes('id'));
      expect(field.attributes('aria-activedescendant')).toBe(wrapper.get('[role="option"]').attributes('id'));
      expect(wrapper.find('input[role="combobox"]').exists()).toBe(false);
      await press(wrapper, 'Enter');
      expect(textOf(wrapper)).toBe('Hola Te devolvemos el dinero.');
      expect(wrapper.emitted('submit')).toBeUndefined();
      expect(fieldOf(wrapper).attributes('aria-activedescendant')).toBeUndefined();
      wrapper.unmount();
    });

    it('closes the shortcut picker with Escape until the caret leaves that shortcut, and never on a slash inside a word', async () => {
      (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ items: [offered] });
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'y/o');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      await type(wrapper, 'y/o /re');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(true);
      await press(wrapper, 'Escape');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      await type(wrapper, 'y/o /ree');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      await type(wrapper, 'y/o /ree /');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(true);
      wrapper.unmount();
    });

    // ADR-0087 §6: a quick reply's text is markdown; one that does not parse goes in as its literal text.
    it('inserts a quick reply with its formatting and its inline files, and one that does not parse as literal text', async () => {
      const formatted = { ...rendered, text: `Seguí la **guía**: [guia.pdf](attachment:${FILE})`, attachments: [{ id: FILE, fileName: 'guia.pdf', size: 3, scanStatus: 'CLEAN' }], skipped: [] };
      (globalThis as Record<string, unknown>).$fetch = vi
        .fn()
        .mockResolvedValueOnce({ items: [offered] })
        .mockResolvedValueOnce(formatted)
        .mockResolvedValueOnce({ items: [offered] })
        .mockResolvedValueOnce({ ...rendered, text: '<b>hola</b>', attachments: [], skipped: [] });
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await flushPromises();
      await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
      await flushPromises();
      await wrapper.get('[role="option"]').trigger('click');
      await flushPromises();
      expect(fieldOf(wrapper).get('strong').text()).toBe('guía');
      expect(fieldOf(wrapper).get('[data-kind="file"]').text()).toBe('guia.pdf');
      await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
      await flushPromises();
      await wrapper.get('[role="option"]').trigger('click');
      await flushPromises();
      expect(textOf(wrapper)).toBe('Seguí la guía: guia.pdf<b>hola</b>');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')).toEqual([[`Seguí la **guía**: [guia.pdf](attachment:${FILE})\\<b\\>hola\\</b\\>`, [FILE], false]]);
      wrapper.unmount();
    });

    it('offers no quick replies while the mailbox is read-only', () => {
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', locked: true } });
      expect(wrapper.get('[data-part="open-quick-replies"]').attributes('disabled')).toBeDefined();
    });
  });
});

// ADR-0170 §4, «Insertar artículo»: a link to an article of the academy of the product, with its title.
describe('the articles of the reply', () => {
  const LINKS = '/api/knowledge/products/p1/article-links';
  const keys = { id: 'a1', title: 'Cambiar la clave [paso a paso]', summary: 'Los pasos', url: 'https://app.example.com/academia?vista=(1)&tasuke-article=a1', matchesTopic: true, language: 'es' as const, translations: [] };
  const quickReply = { id: 'r1', scope: 'PRODUCT', teamId: null, teamName: null, title: 'Reembolso', shortcut: 'reembolso', text: 'Hola', topicIds: [], usage: 'ANY', attachmentCount: 0, matchesTicketTopic: false };
  const articles = { productId: 'p1', topicId: 't1' };
  const serve = (items: readonly unknown[]) => {
    const api = vi.fn((url: string) => Promise.resolve({ items: url === LINKS ? items : [quickReply] }));
    (globalThis as Record<string, unknown>).$fetch = api;
    return api;
  };
  const open = async (props: Record<string, unknown> = {}) => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', articles, ...props }, attachTo: document.body });
    await flushPromises();
    return wrapper;
  };
  const button = '[data-part="open-articles"]';
  const [articlePicker, quickPicker] = ['[data-part="article-picker"]', '[data-part="quick-reply-picker"]'];

  it('inserts the chosen one at the caret as a link with its title, and what is written next is no part of it', async () => {
    const api = serve([keys]);
    const wrapper = await open();
    expect(api).toHaveBeenCalledExactlyOnceWith(LINKS, { method: 'POST', body: { q: '', topicId: 't1' } });
    await write(wrapper, 'Mira  y me cuentas', 5);
    expect(wrapper.get(button).text()).toBe('Insertar artículo');
    expect(wrapper.get(button).attributes('aria-expanded')).toBe('false');
    await wrapper.get(button).trigger('click');
    await flushPromises();
    expect(wrapper.get(button).attributes('aria-expanded')).toBe('true');
    await wrapper.get('[role="option"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledOnce();
    expect(wrapper.find(articlePicker).exists()).toBe(false);
    expect(textOf(wrapper)).toBe('Mira Cambiar la clave [paso a paso] y me cuentas');
    const { view } = editorOf(wrapper);
    view.dispatch(view.state.tr.insertText(',')); // typed right after it
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Mira [Cambiar la clave \\[paso a paso\\]](https://app.example.com/academia?vista=%281%29&tasuke-article=a1), y me cuentas', [], false]]);
    wrapper.unmount();
  });

  it('goes in a line of its own after a code block, which takes no links and stays as it was', async () => {
    serve([keys]);
    const wrapper = await open();
    const editor = editorOf(wrapper);
    editor.commands.setContent({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: 'Error 500' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Saludos' }] }] }, { emitUpdate: true });
    editor.commands.setTextSelection({ from: 1, to: 6 }); // «Error»
    await wrapper.get(button).trigger('click');
    await flushPromises();
    await wrapper.get('[role="option"]').trigger('click');
    editor.view.dispatch(editor.view.state.tr.insertText('.')); // typed right after it
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['```\nError 500\n```\n\n[Cambiar la clave \\[paso a paso\\]](https://app.example.com/academia?vista=%281%29&tasuke-article=a1).\n\nSaludos', [], false]]);
    wrapper.unmount();
  });

  it('are asked for when the composer opens, and there is no button when the product has none to link or they could not be read', async () => {
    const api = serve([]);
    const wrapper = await open({ articles: undefined });
    expect(api).not.toHaveBeenCalled();
    await wrapper.setProps({ articles });
    await flushPromises();
    expect(api).toHaveBeenCalledOnce();
    expect(wrapper.find(button).exists()).toBe(false);
    api.mockResolvedValue({ items: [keys] });
    await wrapper.setProps({ articles: { ...articles } }); // the ticket was read again
    await flushPromises();
    expect(api).toHaveBeenCalledOnce();
    await wrapper.setProps({ articles: { ...articles, topicId: 't2' } });
    await flushPromises();
    expect(wrapper.find(button).exists()).toBe(true);
    api.mockRejectedValue(new Error('down'));
    await wrapper.setProps({ articles: { productId: 'p2', topicId: null } });
    await flushPromises();
    expect(wrapper.find(button).exists()).toBe(false);
    wrapper.unmount();
  });

  it('and the quick replies are never open at once', async () => {
    serve([keys]);
    const wrapper = await open();
    await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
    await flushPromises();
    await wrapper.get(button).trigger('click');
    await flushPromises();
    expect([wrapper.find(quickPicker).exists(), wrapper.find(articlePicker).exists()]).toEqual([false, true]);
    expect(document.activeElement).toBe(wrapper.get(`${articlePicker} input`).element);
    await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
    await flushPromises();
    expect([wrapper.find(quickPicker).exists(), wrapper.find(articlePicker).exists()]).toEqual([true, false]);
    await write(wrapper, 'Hola /reem');
    await wrapper.get(button).trigger('click');
    await flushPromises();
    expect([wrapper.find(quickPicker).exists(), wrapper.find(articlePicker).exists()]).toEqual([false, true]);
    await write(wrapper, 'Hola /reem /ree');
    expect([wrapper.find(quickPicker).exists(), wrapper.find(articlePicker).exists()]).toEqual([true, false]);
    wrapper.unmount();
  });

  it('are put away when the reply was sent or left, and cannot be inserted in one that cannot be written', async () => {
    serve([keys]);
    const wrapper = await open();
    await wrapper.get(button).trigger('click');
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect(wrapper.find(articlePicker).exists()).toBe(false);
    await wrapper.get(button).trigger('click');
    await wrapper.setProps({ articles: undefined }); // the agent left the reply
    await wrapper.setProps({ articles });
    await flushPromises();
    expect([wrapper.find(button).exists(), wrapper.find(articlePicker).exists()]).toEqual([true, false]);
    await wrapper.setProps({ busy: true });
    expect(wrapper.get(button).attributes('disabled')).toBeDefined();
    await wrapper.setProps({ busy: false, locked: true });
    expect(wrapper.get(button).attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  // Opened over the text, under its button: it is put away by a click anywhere else.
  it('are put away by a click outside them, never by one on the list, and closing with Escape gives the text back', async () => {
    serve([keys]);
    const wrapper = await open();
    const press = async (element: Element) => {
      element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      await nextTick();
    };
    await wrapper.get(button).trigger('click');
    await flushPromises();
    await press(wrapper.get(`${articlePicker} [role="option"]`).element);
    expect(wrapper.find(articlePicker).exists()).toBe(true);
    await press(document.body);
    expect([wrapper.find(articlePicker).exists(), wrapper.get(button).attributes('aria-expanded')]).toEqual([false, 'false']);
    await wrapper.get(button).trigger('click');
    await flushPromises();
    await wrapper.get(`${articlePicker} input`).trigger('keydown', { key: 'Escape' });
    expect(wrapper.find(articlePicker).exists()).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(wrapper.get('[role="textbox"]').element)); // the editor takes the focus on the next frame
    wrapper.unmount();
  });

  it('mark in the list what the customer of the ticket already read', async () => {
    serve([keys]);
    const wrapper = await open({ readings: [{ articleId: 'a1', title: 'x', place: 'REQUEST', readAt: '2026-12-24T12:00:00.000Z', resolved: false, published: true }] });
    await wrapper.get(button).trigger('click');
    await flushPromises();
    expect(wrapper.get(`${articlePicker} [data-part="mark"]`).text()).toBe(es.tickets.articles.readUnsolved);
    wrapper.unmount();
  });
});

// ADR-0127 §2: who the reply goes to, between the composer's title and the editor, as a mail client says it; the editor refers to it.
describe('the recipients of the reply', () => {
  const copies = [{ address: 'bob@acme.example.com', contactId: 'ct2', displayName: 'Bob Stone' }, { address: 'carol@supplier.example.org' }, { address: 'it@acme.example.com' }, { address: 'boss@acme.example.com' }, { address: 'ops@acme.example.com' }];

  it('says «Para» the contact and «Cc» the first three by name or address, and how many more', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', contactName: 'Jane Customer', copies } });
    await flushPromises();
    const recipients = wrapper.get('[data-part="reply-recipients"]');
    expect(recipients.element.tagName).toBe('DL');
    expect(recipients.findAll('dt').map((term) => term.text())).toEqual(['Para', 'Cc']);
    expect(recipients.get('[data-part="reply-to"]').text()).toBe('Jane Customer');
    expect(recipients.get('[data-part="reply-cc"]').text()).toBe('Bob Stone, carol@supplier.example.org, it@acme.example.com y 2 más');
  });

  it('sits between the title and the editor, is referred to by the editor and is no live region', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', contactName: 'Jane Customer', copies: copies.slice(0, 2) }, attachTo: document.body });
    await flushPromises();
    const recipients = wrapper.get('[data-part="reply-recipients"]');
    const head = wrapper.get('[data-part="reply-head"]').element;
    const frame = wrapper.get('[data-part="rich-frame"]').element;
    expect(head.compareDocumentPosition(recipients.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(recipients.element.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(recipients.get('[data-part="reply-cc"]').text()).toBe('Bob Stone, carol@supplier.example.org');
    expect(fieldOf(wrapper).attributes('aria-describedby')?.split(' ')).toContain(recipients.attributes('id'));
    expect(recipients.attributes('role')).toBeUndefined();
    expect(recipients.attributes('aria-live')).toBeUndefined();
    wrapper.unmount();
  });

  it('says nothing of recipients when nobody is in copy', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', contactName: 'Jane Customer', copies: [] } });
    await flushPromises();
    expect(wrapper.find('[data-part="reply-recipients"]').exists()).toBe(false);
    expect(fieldOf(wrapper).attributes('aria-describedby')).not.toMatch(/recipients/);
  });
});

// ADR-0141 §3, §5: the «Cc» line of the help desk on an e-mail ticket is editable; the edits stay in the composer and travel with the reply.
describe('the copy of the reply, edited in the composer (ADR-0141 §3, §5)', () => {
  const bob = { address: 'bob@acme.example.com', contactId: 'ct2', displayName: 'Bob Stone' };
  const carol = { address: 'carol@supplier.example.org' };
  const mount_ = (props: Record<string, unknown> = {}) => mount(ReplyComposer, { props: { busy: false, ticketId: 't1', contactName: 'Jane Customer', copies: [bob, carol], editableCopy: true, ...props } });
  const addTo = async (wrapper: ReturnType<typeof mount>, text: string): Promise<void> => {
    await wrapper.get('[data-part="reply-cc-field"] input').setValue(text);
    await wrapper.get('[data-part="reply-cc-field"] [data-part="copy-add"]').trigger('click');
  };
  const send = async (wrapper: ReturnType<typeof mount>): Promise<void> => {
    await write(wrapper, 'Hola');
    await wrapper.get('form').trigger('submit');
  };

  it('keeps the line as it was when the copy is not editable: no buttons, no field', async () => {
    const wrapper = mount_({ editableCopy: false });
    await flushPromises();
    expect(wrapper.get('[data-part="reply-cc"]').text()).toBe('Bob Stone, carol@supplier.example.org');
    expect(wrapper.find('[data-part="reply-cc-field"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="reply-cc-remove"]').exists()).toBe(false);
  });

  it('shows each address with a button to take it out, named by the address, and a field «Agregar», also when nobody is in copy', async () => {
    const wrapper = mount_();
    await flushPromises();
    const people = wrapper.findAll('[data-part="reply-cc-person"]');
    expect(people.map((person) => person.text())).toEqual([expect.stringContaining('Bob Stone'), expect.stringContaining('carol@supplier.example.org')]);
    expect(wrapper.findAll('[data-part="reply-cc-remove"]').map((button) => button.attributes('aria-label'))).toEqual(['Quitar de la copia: bob@acme.example.com', 'Quitar de la copia: carol@supplier.example.org']);
    expect(wrapper.get('[data-part="reply-cc-field"] label').text()).toBe('Agregar');
    const empty = mount_({ copies: [] });
    await flushPromises();
    expect(empty.find('[data-part="reply-recipients"]').exists()).toBe(true);
    expect(empty.findAll('[data-part="reply-cc-person"]')).toHaveLength(0);
    expect(empty.find('[data-part="reply-cc-field"]').exists()).toBe(true);
  });

  it('keeps the recipients under the editor description, with the field inside it', async () => {
    const wrapper = mount_();
    await flushPromises();
    const recipients = wrapper.get('[data-part="reply-recipients"]');
    expect(fieldOf(wrapper).attributes('aria-describedby')?.split(' ')).toContain(recipients.attributes('id'));
    expect(recipients.find('[data-part="reply-cc-field"]').exists()).toBe(true);
  });

  it('sends only what changed: the addresses added here and the ones taken out', async () => {
    const wrapper = mount_();
    await flushPromises();
    await addTo(wrapper, 'Ana@Acme.example.com, dave@acme.example.com');
    await wrapper.findAll('[data-part="reply-cc-remove"]')[1]?.trigger('click');
    expect(wrapper.findAll('[data-part="reply-cc-person"]').map((person) => person.text().replace(/\s+/g, ' '))).toEqual([
      expect.stringContaining('Bob Stone'),
      expect.stringContaining('ana@acme.example.com'),
      expect.stringContaining('dave@acme.example.com'),
    ]);
    await send(wrapper);
    expect(wrapper.emitted('submit')).toEqual([['Hola', [], false, { cc: { add: ['ana@acme.example.com', 'dave@acme.example.com'], remove: ['carol@supplier.example.org'] } }]]);
  });

  it('sends nothing about the copy when it was not touched, or when an edit was undone by the next one', async () => {
    const wrapper = mount_();
    await flushPromises();
    await addTo(wrapper, 'ana@acme.example.com');
    await wrapper.findAll('[data-part="reply-cc-remove"]')[2]?.trigger('click');
    await send(wrapper);
    expect(wrapper.emitted('submit')).toEqual([['Hola', [], false]]);
  });

  it('empties the field after adding, and does not send the reply when Enter adds', async () => {
    const wrapper = mount_();
    await flushPromises();
    await addTo(wrapper, 'ana@acme.example.com');
    expect((wrapper.get('[data-part="reply-cc-field"] input').element as HTMLInputElement).value).toBe('');
    await wrapper.get('[data-part="reply-cc-field"] input').setValue('dave@acme.example.com');
    await wrapper.get('[data-part="reply-cc-field"] input').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.findAll('[data-part="reply-cc-person"]')).toHaveLength(4);
  });

  it('clears the edits once the reply was scheduled, and puts them back with an undone reply', async () => {
    const wrapper = mount_();
    await flushPromises();
    await addTo(wrapper, 'ana@acme.example.com');
    await wrapper.findAll('[data-part="reply-cc-remove"]')[0]?.trigger('click');
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await flushPromises();
    expect(wrapper.findAll('[data-part="reply-cc-person"]').map((person) => person.text())).toEqual([expect.stringContaining('Bob Stone'), expect.stringContaining('carol@supplier.example.org')]);
    await (wrapper.vm as unknown as { restore: Restore }).restore('Texto', 'MARKDOWN', [], { add: ['ana@acme.example.com'], remove: ['bob@acme.example.com'] }, true);
    await flushPromises();
    expect(wrapper.findAll('[data-part="reply-cc-person"]').map((person) => person.text())).toEqual([expect.stringContaining('carol@supplier.example.org'), expect.stringContaining('ana@acme.example.com')]);
    expect((wrapper.get('[data-part="include-conversation"] input').element as HTMLInputElement).checked).toBe(true);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Texto', [], false, { cc: { add: ['ana@acme.example.com'], remove: ['bob@acme.example.com'] }, includeConversation: true }]]);
  });

  describe('«Incluir la conversación»', () => {
    const box = (wrapper: ReturnType<typeof mount>) => wrapper.find('[data-part="include-conversation"] input');

    it('is not offered while nobody new is in copy', async () => {
      const wrapper = mount_();
      await flushPromises();
      expect(box(wrapper).exists()).toBe(false);
    });

    it('is offered, unchecked and explained, once an address is added here', async () => {
      const wrapper = mount_();
      await flushPromises();
      await addTo(wrapper, 'ana@acme.example.com');
      const input = box(wrapper);
      expect(input.exists()).toBe(true);
      expect((input.element as HTMLInputElement).checked).toBe(false);
      expect(wrapper.get('[data-part="include-conversation"] label').text()).toBe('Incluir la conversación');
      const hint = wrapper.get('[data-part="include-conversation-hint"]');
      expect(hint.text()).toBe('Todos los destinatarios verán los mensajes anteriores del ticket.');
      expect(input.attributes('aria-describedby')).toBe(hint.attributes('id'));
    });

    it('is offered for an address still waiting for its first reply, and goes when that address is taken out', async () => {
      const wrapper = mount_({ copies: [bob, { address: 'new@acme.example.com', awaitingFirstReply: true }] });
      await flushPromises();
      expect(box(wrapper).exists()).toBe(true);
      await wrapper.findAll('[data-part="reply-cc-remove"]')[1]?.trigger('click');
      expect(box(wrapper).exists()).toBe(false);
    });

    it('is sent only when checked, and is reset when no new address remains', async () => {
      const wrapper = mount_();
      await flushPromises();
      await addTo(wrapper, 'ana@acme.example.com');
      await box(wrapper).setValue(true);
      await send(wrapper);
      expect(wrapper.emitted('submit')).toEqual([['Hola', [], false, { cc: { add: ['ana@acme.example.com'] }, includeConversation: true }]]);
      (wrapper.vm as unknown as { clear: () => void }).clear();
      await flushPromises();
      expect(box(wrapper).exists()).toBe(false);
      await addTo(wrapper, 'dave@acme.example.com');
      expect((box(wrapper).element as HTMLInputElement).checked).toBe(false);
      await box(wrapper).setValue(true);
      await wrapper.findAll('[data-part="reply-cc-remove"]')[2]?.trigger('click'); // dave goes: no new address remains
      expect(box(wrapper).exists()).toBe(false);
      await send(wrapper);
      expect(wrapper.emitted('submit')?.[1]).toEqual(['Hola', [], false]);
    });

    it('is not offered when the copy is not editable, even with an address that waits for its first reply', async () => {
      const wrapper = mount_({ editableCopy: false, copies: [{ address: 'new@acme.example.com', awaitingFirstReply: true }] });
      await flushPromises();
      expect(box(wrapper).exists()).toBe(false);
    });
  });
});

// ADR-0145 §8: the reply asks for the missing fields with a link the e-mail carries under its text; the agent never sees the link, only the mark.
describe('the link to complete the missing fields (ADR-0145 §8)', () => {
  type Asking = { askForFields: (text: string) => Promise<void>; restore: (...args: unknown[]) => Promise<void>; clear: () => void };
  const mount_ = () => mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
  const handle = (wrapper: ReturnType<typeof mount_>) => wrapper.vm as unknown as Asking;
  const mark = (wrapper: ReturnType<typeof mount_>) => wrapper.find('[data-part="request-missing-fields"] input');
  const checked = (wrapper: ReturnType<typeof mount_>) => (mark(wrapper).element as HTMLInputElement).checked;
  const submit = async (wrapper: ReturnType<typeof mount_>) => {
    await wrapper.trigger('submit');
    return wrapper.emitted('submit')?.at(-1);
  };

  it('is not offered until the agent asks for the fields', async () => {
    const wrapper = mount_();
    await flushPromises();
    expect(mark(wrapper).exists()).toBe(false);
    await write(wrapper, 'Hola');
    expect(await submit(wrapper)).toEqual(['Hola', [], false]);
  });

  it('opens with the suggested text and the mark on, explained, and goes with the reply', async () => {
    const wrapper = mount_();
    await flushPromises();
    await handle(wrapper).askForFields('Necesitamos:\n\n- Obra');
    await flushPromises();
    expect(textOf(wrapper)).toContain('Obra');
    expect(checked(wrapper)).toBe(true);
    const block = wrapper.get('[data-part="request-missing-fields"]');
    expect(block.get('label').text()).toBe('Incluye el enlace para completar los campos');
    expect(block.get('p').text()).toBe('El correo lleva el enlace debajo de tu texto y vence en 14 días. También lo reciben las personas en copia.');
    expect(mark(wrapper).attributes('aria-describedby')).toBe(block.get('p').attributes('id'));
    expect(await submit(wrapper)).toEqual(['Necesitamos:\n\n- Obra', [], false, { requestMissingFields: true }]);
  });

  it('sends only the text once the mark is off, also right after a refusal of the same text', async () => {
    const wrapper = mount_();
    await flushPromises();
    await handle(wrapper).askForFields('Necesitamos la obra');
    await flushPromises();
    await submit(wrapper);
    await mark(wrapper).setValue(false);
    expect(await submit(wrapper)).toEqual(['Necesitamos la obra', [], false]);
    expect(wrapper.emitted('submit')).toHaveLength(2);
  });

  it('keeps the draft the agent already had, and only adds the mark', async () => {
    const wrapper = mount_();
    await flushPromises();
    await write(wrapper, 'Mi borrador');
    await handle(wrapper).askForFields('Necesitamos la obra');
    await flushPromises();
    expect(textOf(wrapper)).toBe('Mi borrador');
    expect(checked(wrapper)).toBe(true);
  });

  it('starts the next reply without it, and brings it back with an undone one', async () => {
    const wrapper = mount_();
    await flushPromises();
    await handle(wrapper).askForFields('Necesitamos la obra');
    handle(wrapper).clear();
    await flushPromises();
    expect(mark(wrapper).exists()).toBe(false);
    await handle(wrapper).restore('Necesitamos la obra', 'PLAIN', [], undefined, false, true);
    await flushPromises();
    expect(checked(wrapper)).toBe(true);
    await handle(wrapper).restore('Otra', 'PLAIN');
    await flushPromises();
    expect(mark(wrapper).exists()).toBe(false);
  });
});
