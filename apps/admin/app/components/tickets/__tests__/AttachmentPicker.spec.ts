// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentPicker from '../AttachmentPicker.vue';

type Picker = { attachmentIds: () => string[]; uploading: boolean; clear: () => void };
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

  it('says why a file was refused, with the words of the code, and keeps the others', async () => {
    fetchMock.mockRejectedValueOnce({ data: { code: 'ATTACHMENT_TYPE_NOT_ALLOWED' } }).mockResolvedValueOnce(uploaded('a2', 'b.png'));
    const wrapper = mount(AttachmentPicker, { props: { ticketId: 't1' } });
    await pick(wrapper, [new File(['MZ'], 'a.pdf'), new File(['png!'], 'b.png')]);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Ese tipo de archivo no se acepta: solo imágenes, PDF, texto, documentos de Office u OpenDocument sin macros y correos.');
    expect((wrapper.vm as unknown as Picker).attachmentIds()).toEqual(['a2']);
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
});
