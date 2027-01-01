// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentPicker from '../AttachmentPicker.vue';

type Picker = { attachmentIds: () => string[]; uploading: boolean; clear: () => void; seed: (files: ReadonlyArray<{ id: string; fileName: string; size: number; scanStatus: string }>) => void };
const uploaded = (id: string, filename: string) => ({ id, filename, contentType: 'image/png', size: 4, scanStatus: 'NOT_SCANNED' });

function pick(wrapper: ReturnType<typeof mount>, files: File[]): Promise<void> {
  const input = wrapper.get('[data-part="attachment-input"]');
  Object.defineProperty(input.element, 'files', { value: files, configurable: true });
  return input.trigger('change');
}

describe('the files of a message being written (ADR-0049)', () => {
  const fetchMock = vi.fn();
  (globalThis as Record<string, unknown>).$fetch = fetchMock;
  afterEach(() => fetchMock.mockReset());

  it('uploads each chosen file at once through the BFF and gives the ids of those that arrived', async () => {
    fetchMock.mockResolvedValueOnce(uploaded('a1', 'captura.png'));
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    await pick(wrapper, [new File(['png!'], 'captura.png', { type: 'image/png' })]);
    await flushPromises();
    const [url, options] = fetchMock.mock.calls[0] as [string, { method: string; body: FormData }];
    expect(url).toBe('/api/tickets/t1/attachments');
    expect(options.method).toBe('POST');
    expect((options.body.get('file') as File).name).toBe('captura.png');
    expect((wrapper.vm as unknown as Picker).attachmentIds()).toEqual(['a1']);
    expect(wrapper.text()).toContain('Sin analizar');
  });

  // ADR-0193 §4: also when attaching, so the agent knows what the customer is about to get.
  it('warns, by name, about the files the antivirus could not check, and still sends them', async () => {
    fetchMock.mockResolvedValueOnce({ ...uploaded('a1', 'plan.zip'), scanStatus: 'UNSCANNABLE' }).mockResolvedValueOnce({ ...uploaded('a2', 'b.png'), scanStatus: 'CLEAN' });
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    expect(wrapper.find('[data-part="attachments-unscannable"]').exists()).toBe(false);
    await pick(wrapper, [new File(['PK'], 'plan.zip'), new File(['png!'], 'b.png')]);
    await flushPromises();
    expect(wrapper.findAll('[data-part="attachment-item"]').map((item) => item.text().includes('No se pudo analizar'))).toEqual([true, false]);
    expect(wrapper.get('[data-part="attachments-unscannable"]').text()).toBe('El antivirus no pudo revisar plan.zip. Envía solo archivos en los que confíes.');
    expect((wrapper.vm as unknown as Picker).attachmentIds()).toEqual(['a1', 'a2']);
    await wrapper.get('button[aria-label="Quitar plan.zip"]').trigger('click');
    expect(wrapper.find('[data-part="attachments-unscannable"]').exists()).toBe(false);
  });

  it('says why a file was refused, with the words of the code, and keeps the others', async () => {
    fetchMock.mockRejectedValueOnce({ data: { code: 'ATTACHMENT_TYPE_NOT_ALLOWED' } }).mockResolvedValueOnce(uploaded('a2', 'b.png'));
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    await pick(wrapper, [new File(['MZ'], 'a.pdf'), new File(['png!'], 'b.png')]);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Ese tipo de archivo no se acepta: solo imágenes, PDF, texto, documentos de Office u OpenDocument sin macros y correos.');
    expect((wrapper.vm as unknown as Picker).attachmentIds()).toEqual(['a2']);
  });

  it('says of an Excel workbook with macros that it is the macros, and how to send it (ADR-0180)', async () => {
    fetchMock.mockRejectedValueOnce({ data: { data: { code: 'ATTACHMENT_TYPE_NOT_ALLOWED', field: 'file', reason: 'MACROS' } } });
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    await pick(wrapper, [new File(['xls'], 'ventas.xls')]);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Este Excel (.xls) tiene macros, o una contraseña que no deja comprobarlo, y por seguridad no se acepta. Guárdalo como .xlsx sin contraseña y vuelve a adjuntarlo.');
  });

  it('refuses before uploading a file over the limit', async () => {
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    const big = new File(['x'], 'big.pdf');
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    await pick(wrapper, [big]);
    await flushPromises();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain('10 MB');
  });

  it('takes files dropped on it, and lets one be removed', async () => {
    fetchMock.mockResolvedValueOnce(uploaded('a3', 'c.png'));
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    await wrapper.get('[data-part="attachments"]').trigger('drop', { dataTransfer: { files: [new File(['png!'], 'c.png')] } });
    await flushPromises();
    expect((wrapper.vm as unknown as Picker).attachmentIds()).toEqual(['a3']);
    await wrapper.get('button[aria-label="Quitar c.png"]').trigger('click');
    expect((wrapper.vm as unknown as Picker).attachmentIds()).toEqual([]);
  });

  // ADR-0080 §7: the files of a quick reply arrive as pending copies the API already made; they go with the message like any other, and can be taken out of the draft.
  it('takes the pending copies of a quick reply as files that arrived, which can be removed', async () => {
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    const picker = wrapper.vm as unknown as Picker;
    picker.seed([
      { id: 'c1', fileName: 'guia.pdf', size: 2048, scanStatus: 'CLEAN' },
      { id: 'c2', fileName: 'logo.png', size: 10, scanStatus: 'NOT_SCANNED' },
    ]);
    await flushPromises();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(picker.attachmentIds()).toEqual(['c1', 'c2']);
    expect(wrapper.emitted('change')?.at(-1)).toEqual([{ ids: ['c1', 'c2'], uploading: false }]);
    expect(wrapper.text()).toContain('guia.pdf');
    expect(wrapper.text()).toContain('Sin analizar');
    await wrapper.get('button[aria-label="Quitar guia.pdf"]').trigger('click');
    expect(picker.attachmentIds()).toEqual(['c2']);
  });

  it('says before sending that a copy does not fit in the message, and does not send it', async () => {
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    const picker = wrapper.vm as unknown as Picker;
    picker.seed(Array.from({ length: 11 }, (_, index) => ({ id: `c${index}`, fileName: `f${index}.pdf`, size: 1, scanStatus: 'CLEAN' })));
    await flushPromises();
    expect(picker.attachmentIds()).toHaveLength(10);
    expect(wrapper.get('[role="alert"]').text()).toContain('10');
  });

  it('says before sending that a copy would take the message over its total, and does not send it (the draft first, then the copies in order)', async () => {
    const MIB = 1024 * 1024;
    fetchMock.mockResolvedValueOnce({ ...uploaded('a1', 'contrato.pdf'), size: 9 * MIB });
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1', maxTotalBytes: 18 * MIB } });
    const picker = wrapper.vm as unknown as Picker;
    await pick(wrapper, [new File([new Uint8Array(9 * MIB)], 'contrato.pdf', { type: 'application/pdf' })]);
    await flushPromises();
    picker.seed([
      { id: 'c1', fileName: 'guia.pdf', size: 6 * MIB, scanStatus: 'CLEAN' },
      { id: 'c2', fileName: 'manual.pdf', size: 4 * MIB, scanStatus: 'CLEAN' },
      { id: 'c3', fileName: 'logo.png', size: 3 * MIB, scanStatus: 'CLEAN' },
    ]);
    await flushPromises();
    expect(picker.attachmentIds()).toEqual(['a1', 'c1', 'c3']);
    const refused = wrapper.findAll('[data-part="attachment-item"]').filter((item) => item.attributes('data-state') === 'failed');
    expect(refused.map((item) => item.find('.files__name').text())).toEqual(['manual.pdf']);
    expect(refused[0]?.get('[role="alert"]').text()).toBe('No cabe en el mensaje: pasaría de 18 MB en total. No se envía.');
    expect(wrapper.emitted('change')?.at(-1)).toEqual([{ ids: ['a1', 'c1', 'c3'], uploading: false }]);
  });

  it('counts only the files of the copies when the message has no total to keep', async () => {
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    const picker = wrapper.vm as unknown as Picker;
    picker.seed([
      { id: 'c1', fileName: 'guia.pdf', size: 10 * 1024 * 1024, scanStatus: 'CLEAN' },
      { id: 'c2', fileName: 'manual.pdf', size: 10 * 1024 * 1024, scanStatus: 'CLEAN' },
    ]);
    await flushPromises();
    expect(picker.attachmentIds()).toEqual(['c1', 'c2']);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });
  // ADR-0087 §4: an image pasted or dropped in the text goes up the same way, and the editor puts it where it fell.
  it('uploads a file the editor gives it like a chosen one, and answers what it became', async () => {
    fetchMock.mockResolvedValueOnce(uploaded('a1', 'captura.png'));
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    const picker = wrapper.vm as unknown as Picker & { upload: (file: File) => Promise<unknown> };
    await expect(picker.upload(new File(['png!'], 'captura.png', { type: 'image/png' }))).resolves.toEqual({ id: 'a1', name: 'captura.png', contentType: 'image/png' });
    expect(picker.attachmentIds()).toEqual(['a1']);
    expect(wrapper.findAll('[data-part="attachment-item"]')).toHaveLength(1);
  });

  it('answers nothing for a file it refused, and says why next to it', async () => {
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    const picker = wrapper.vm as unknown as Picker & { upload: (file: File) => Promise<unknown> };
    const big = new File(['x'], 'enorme.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await expect(picker.upload(big)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
  });

  it('says which file the agent removed, so the text drops it too', async () => {
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    (wrapper.vm as unknown as Picker).seed([{ id: 'c1', fileName: 'guia.pdf', size: 3, scanStatus: 'CLEAN' }]);
    await flushPromises();
    await wrapper.get('[data-part="attachment-item"] button').trigger('click');
    expect(wrapper.emitted('removed')).toEqual([['c1']]);
  });

  // The files of a draft are chips inside the editor's frame; what attaches them is the attach tool of the editor's bar, so the list has no button or box of its own.
  it('lists its files as chips with no button or box of its own, and opens its chooser when asked', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    expect(wrapper.find('[data-part="attach"]').exists()).toBe(false);
    expect(wrapper.text()).toBe('');
    (wrapper.vm as unknown as { choose: () => void }).choose();
    expect(click).toHaveBeenCalledOnce();
    (wrapper.vm as unknown as Picker).seed([{ id: 'c1', fileName: 'guia.pdf', size: 2048, scanStatus: 'CLEAN' }]);
    await flushPromises();
    const chip = wrapper.get('[data-part="attachment-item"]');
    expect(chip.classes()).toContain('chip');
    expect(chip.get('button').attributes('aria-label')).toBe('Quitar guia.pdf');
    click.mockRestore();
  });

  it('takes files added to an empty draft (dropped on the editor frame) and says when it is full', async () => {
    fetchMock.mockResolvedValueOnce(uploaded('a1', 'captura.png'));
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    const picker = wrapper.vm as unknown as Picker & { add: (files: File[]) => void; full: boolean };
    expect(picker.full).toBe(false);
    picker.add([new File(['png!'], 'captura.png', { type: 'image/png' })]);
    await flushPromises();
    expect(picker.attachmentIds()).toEqual(['a1']);
    picker.seed(Array.from({ length: 9 }, (_, index) => ({ id: `c${String(index)}`, fileName: `f${String(index)}.pdf`, size: 1, scanStatus: 'CLEAN' })));
    await flushPromises();
    expect(picker.full).toBe(true);
  });
});
