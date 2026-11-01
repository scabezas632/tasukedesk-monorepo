// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { describe, expect, it, vi } from 'vitest';
import RichTextEditor from '../RichTextEditor.vue';
import { contentOfMarkdown } from '../../../utils/rich-text';
import type { RichTextState, UploadedFile } from '../../../utils/rich-text';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';

const make = (props: Record<string, unknown> = {}) =>
  mount(RichTextEditor, { props: { labelledby: 'label', imageSource: (id: string) => `/preview/${id}`, ...props }, attachTo: document.body });

type Wrapper = ReturnType<typeof make>;
const editorOf = (wrapper: Wrapper): Editor => (wrapper.vm as unknown as { editor: Editor }).editor;
const lastState = (wrapper: Wrapper): RichTextState => {
  const events = wrapper.emitted('change') ?? [];
  return events[events.length - 1]?.[0] as RichTextState;
};
/** Types as the browser does: through the view's text input, so input rules run. */
const type = (editor: Editor, text: string): void => {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp('handleTextInput', (handler) => handler(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)));
    if (handled !== true) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
  }
};
const paste = (editor: Editor, data: { files?: File[]; html?: string }): boolean => {
  const event = { clipboardData: { files: data.files ?? [], getData: (kind: string) => (kind === 'text/html' ? (data.html ?? '') : '') }, preventDefault: vi.fn() } as unknown as ClipboardEvent;
  return editor.view.someProp('handlePaste', (handler) => handler(editor.view, event, Slice.empty)) === true;
};

describe('the visual editor (ADR-0087 §4)', () => {
  it('is a labelled multi-line text box with a labelled toolbar whose buttons say whether they apply', async () => {
    const wrapper = make();
    await flushPromises();
    const field = wrapper.get('[role="textbox"]');
    expect(field.attributes()).toMatchObject({ 'aria-multiline': 'true', 'aria-labelledby': 'label', contenteditable: 'true' });
    expect(wrapper.get('[role="toolbar"]').attributes('aria-label')).toBe('Formato del texto');
    const labels = wrapper.findAll('[data-tool]').map((button) => button.attributes('aria-label') ?? button.text());
    expect(labels).toEqual(['Título 1', 'Título 2', 'Título 3', 'Negrita', 'Cursiva', 'Subrayado', 'Tachado', 'Lista con viñetas', 'Lista numerada', 'Cita', 'Código', 'Bloque de código', 'Enlace', 'Emoji']);
    expect(wrapper.get('[data-tool="bold"]').attributes('aria-pressed')).toBe('false');
    wrapper.unmount();
  });

  it('offers only the heading levels of its surface, and images and files only when it can upload them', async () => {
    const wrapper = make({ headingLevels: [2, 3], upload: vi.fn() });
    await flushPromises();
    expect(wrapper.findAll('[data-tool^="h"]').map((button) => button.attributes('data-tool'))).toEqual(['h2', 'h3']);
    expect(wrapper.find('[data-tool="image"]').exists()).toBe(true);
    expect(wrapper.find('[data-tool="file"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('writes what the agent formats as markdown of the subset, never asking them to type it', async () => {
    const wrapper = make();
    await flushPromises();
    const editor = editorOf(wrapper);
    type(editor, 'Hola Jane');
    editor.commands.setTextSelection({ from: 6, to: 10 });
    await wrapper.get('[data-tool="bold"]').trigger('click');
    expect(lastState(wrapper)).toEqual({ markdown: 'Hola **Jane**', length: 13, over: false, blank: false });
    await vi.waitFor(() => expect(wrapper.get('[data-tool="bold"]').attributes('aria-pressed')).toBe('true'));
    wrapper.unmount();
  });

  it('writes a typed :name: as its character', async () => {
    const wrapper = make();
    type(editorOf(wrapper), 'Listo :tada: y :nada:');
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe('Listo 🎉 y :nada:');
    wrapper.unmount();
  });

  it('inserts the character of the emoji chosen in its picker', async () => {
    const wrapper = make();
    await wrapper.get('[data-tool="emoji"]').trigger('click');
    await wrapper.get('[data-part="emoji-search"]').setValue('thumbsup');
    await wrapper.get('[data-part="emoji"]').trigger('click');
    expect(lastState(wrapper).markdown).toBe('👍');
    expect(wrapper.find('[data-part="emoji-picker"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('makes a link only to https or mailto, with visible words', async () => {
    const wrapper = make();
    await wrapper.get('[data-tool="link"]').trigger('click');
    await wrapper.get('[data-part="link-url"]').setValue('http://example.com');
    await wrapper.get('[data-part="link-text"]').setValue('la guía');
    await wrapper.get('[data-part="link-form"]').trigger('submit');
    expect(wrapper.get('[data-part="link-error"]').text()).toBe('La dirección tiene que empezar con https:// o mailto:.');
    await wrapper.get('[data-part="link-url"]').setValue('https://example.com/guia');
    await wrapper.get('[data-part="link-text"]').setValue('  ');
    await wrapper.get('[data-part="link-form"]').trigger('submit');
    expect(wrapper.get('[data-part="link-error"]').text()).toBe('El enlace necesita un texto visible.');
    await wrapper.get('[data-part="link-text"]').setValue('la guía');
    await wrapper.get('[data-part="link-form"]').trigger('submit');
    expect(lastState(wrapper).markdown).toBe('[la guía](https://example.com/guia)');
    wrapper.unmount();
  });

  it('counts the markdown against the limit and says when it is over', async () => {
    const wrapper = make({ max: 10 });
    type(editorOf(wrapper), 'Hola');
    await flushPromises();
    expect(wrapper.get('[data-part="markdown-counter"]').text()).toBe('4 de 10 caracteres con formato');
    type(editorOf(wrapper), ' a todos');
    await flushPromises();
    expect(lastState(wrapper)).toMatchObject({ length: 12, over: true });
    expect(wrapper.get('[data-part="markdown-counter"]').text()).toBe('El mensaje pasa de 10 caracteres con su formato: acórtalo para enviarlo.');
    wrapper.unmount();
  });

  it('uploads a pasted image as a pending file and puts it where the caret is', async () => {
    const upload = vi.fn((file: File): Promise<UploadedFile> => Promise.resolve({ id: IMAGE, name: file.name, contentType: file.type }));
    const wrapper = make({ upload });
    const editor = editorOf(wrapper);
    type(editor, 'Mirá ');
    expect(paste(editor, { files: [new File(['x'], 'captura.png', { type: 'image/png' })] })).toBe(true);
    await flushPromises();
    expect(upload).toHaveBeenCalledOnce();
    expect(lastState(wrapper).markdown).toBe(`Mirá ![captura](attachment:${IMAGE})`);
    expect(wrapper.get('[role="textbox"] img').attributes()).toMatchObject({ src: `/preview/${IMAGE}`, alt: 'captura' });
    wrapper.unmount();
  });

  it('describes an image whose file name is only an extension by that whole name, never with an empty text', async () => {
    const upload = vi.fn((file: File): Promise<UploadedFile> => Promise.resolve({ id: IMAGE, name: file.name, contentType: file.type }));
    const wrapper = make({ upload });
    expect(paste(editorOf(wrapper), { files: [new File(['x'], '.png', { type: 'image/png' })] })).toBe(true);
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe(`![.png](attachment:${IMAGE})`);
    wrapper.unmount();
  });

  it.each([
    ['captura .png', 'captura'],
    ['   .png', '.png'],
    ['   ', 'Imagen'],
  ])('describes an image of a file named %j by a text with words, never a blank one', async (name, alt) => {
    const upload = vi.fn((file: File): Promise<UploadedFile> => Promise.resolve({ id: IMAGE, name: file.name, contentType: file.type }));
    const wrapper = make({ upload });
    expect(paste(editorOf(wrapper), { files: [new File(['x'], name, { type: 'image/png' })] })).toBe(true);
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe(`![${alt}](attachment:${IMAGE})`);
    wrapper.unmount();
  });

  it('lets the agent rewrite the alternative text of the selected image, never leaving it empty', async () => {
    const upload = vi.fn((file: File): Promise<UploadedFile> => Promise.resolve({ id: IMAGE, name: file.name, contentType: file.type }));
    const wrapper = make({ upload });
    const editor = editorOf(wrapper);
    type(editor, 'Mirá ');
    paste(editor, { files: [new File(['x'], 'captura.png', { type: 'image/png' })] });
    await flushPromises();
    expect(wrapper.get('[data-tool="imageAlt"]').attributes('disabled')).toBeDefined();
    editor.commands.setNodeSelection(6); // the image, after the paragraph opens (1) and «Mirá » (5)
    await flushPromises();
    expect(wrapper.get('[data-tool="imageAlt"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-tool="imageAlt"]').trigger('click');
    expect((wrapper.get('[data-part="image-alt-text"]').element as HTMLInputElement).value).toBe('captura');
    await wrapper.get('[data-part="image-alt-text"]').setValue('  ');
    await wrapper.get('[data-part="image-alt-form"]').trigger('submit');
    expect(wrapper.get('[data-part="image-alt-error"]').text()).toBe('La imagen necesita un texto alternativo.');
    await wrapper.get('[data-part="image-alt-text"]').setValue('Pantalla de inicio con el error');
    await wrapper.get('[data-part="image-alt-form"]').trigger('submit');
    expect(wrapper.find('[data-part="image-alt-form"]').exists()).toBe(false);
    expect(lastState(wrapper).markdown).toBe(`Mirá ![Pantalla de inicio con el error](attachment:${IMAGE})`);
    expect(wrapper.get('[role="textbox"] img').attributes('alt')).toBe('Pantalla de inicio con el error');
    wrapper.unmount();
  });

  it('inserts a pasted file that is no inline image as a file of the text', async () => {
    const upload = vi.fn((file: File): Promise<UploadedFile> => Promise.resolve({ id: IMAGE, name: file.name, contentType: file.type }));
    const wrapper = make({ upload });
    paste(editorOf(wrapper), { files: [new File(['x'], 'informe.pdf', { type: 'application/pdf' })] });
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe(`[informe.pdf](attachment:${IMAGE})`);
    wrapper.unmount();
  });

  it('drops the remote images of pasted HTML with a notice, and never fetches them', async () => {
    const upload = vi.fn();
    const fetch = vi.spyOn(globalThis, 'fetch');
    const wrapper = make({ upload });
    expect(paste(editorOf(wrapper), { html: '<p>hola<img src="https://cdn.example/a.png"><img src="https://cdn.example/b.png"></p>' })).toBe(false);
    await flushPromises();
    expect(wrapper.get('[data-part="remote-image-dropped"]').text()).toBe('Se descartaron 2 imágenes remotas del texto pegado: solo se intercalan imágenes subidas como adjunto.');
    expect(upload).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
    wrapper.unmount();
  });

  it('says so when dropped HTML carries remote images, which the editor leaves out', async () => {
    const wrapper = make({ upload: vi.fn() });
    const editor = editorOf(wrapper);
    const event = { dataTransfer: { files: [], getData: (kind: string) => (kind === 'text/html' ? '<img src="https://cdn.example/a.png">' : '') }, preventDefault: vi.fn() } as unknown as DragEvent;
    editor.view.someProp('handleDrop', (handler) => handler(editor.view, event, Slice.empty, false));
    await flushPromises();
    expect(wrapper.get('[data-part="remote-image-dropped"]').text()).toBe('Se descartó una imagen remota del texto pegado: solo se intercalan imágenes subidas como adjunto.');
    wrapper.unmount();
  });

  it('reads pasted HTML through the subset: colours, fonts and remote images go, a table becomes text', async () => {
    const wrapper = make({ knownAttachment: () => false });
    const editor = editorOf(wrapper);
    editor.view.pasteHTML('<p style="color:red"><span style="font-size:30px">Grande</span> <b>fuerte</b> <img src="https://x.test/a.png"></p><table><tr><td>A</td><td>B</td></tr></table><hr><h4>Sub</h4>');
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe('Grande **fuerte**\n\nA · B\n\nSub');
    wrapper.unmount();
  });

  it('takes the images and files of a removed attachment out of the text', async () => {
    const wrapper = make();
    const editor = editorOf(wrapper);
    editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a ' }, { type: 'attachmentImage', attrs: { attachmentId: IMAGE, alt: 'x' } }] }] }, { emitUpdate: true });
    (wrapper.vm as unknown as { removeAttachment: (id: string) => void }).removeAttachment(IMAGE);
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe('a');
    wrapper.unmount();
  });

  // ADR-0087 §5-§6: a saved signature or quick reply opens in the editor with its formatting, and the page does not jump to it.
  it('starts with the content it is given, says it in its first change, and leaves the focus where it was', async () => {
    const wrapper = make({ content: contentOfMarkdown('**Ana** · *Soporte*') });
    await flushPromises();
    expect(lastState(wrapper)).toMatchObject({ markdown: '**Ana** · *Soporte*', blank: false });
    expect(editorOf(wrapper).isFocused).toBe(false);
    wrapper.unmount();
  });

  it('says to assistive technology when its parent finds the text refused', async () => {
    const wrapper = make();
    await flushPromises();
    expect(wrapper.get('[role="textbox"]').attributes('aria-invalid')).toBeUndefined();
    await wrapper.setProps({ invalid: true });
    expect(wrapper.get('[role="textbox"]').attributes('aria-invalid')).toBe('true');
    wrapper.unmount();
  });

  it('cannot be written in while disabled', async () => {
    const wrapper = make({ disabled: true });
    await flushPromises();
    expect(wrapper.get('[role="textbox"]').attributes()).toMatchObject({ contenteditable: 'false', 'aria-disabled': 'true' });
    expect(wrapper.get('[data-tool="bold"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });
});
