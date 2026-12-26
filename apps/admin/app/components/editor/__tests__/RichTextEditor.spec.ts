// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import RichTextEditor from '../RichTextEditor.vue';
import { contentOfMarkdown } from '../../../utils/rich-text';
import type { RichTextState, UploadedFile } from '../../../utils/rich-text';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';

const make = (props: Record<string, unknown> = {}) =>
  mount(RichTextEditor, { props: { labelledby: 'label', imageSource: (id: string) => `/preview/${id}`, ...props }, attachTo: document.body });

type Wrapper = ReturnType<typeof make>;
const editorOf = (wrapper: Wrapper): Editor => (wrapper.vm as unknown as { editor: Editor }).editor;
/**
 * Waits for the editor's `create`, which Tiptap emits on a `window.setTimeout(0)` after mounting: `flushPromises` runs on `setImmediate`, which may come first under load, so
 * a test about the first change waits for this instead.
 */
const created = (wrapper: Wrapper): Promise<void> => {
  const editor = editorOf(wrapper);
  return editor.isInitialized ? Promise.resolve() : new Promise((resolve) => editor.once('create', () => resolve()));
};
const lastState = (wrapper: Wrapper): RichTextState => {
  const events = wrapper.emitted('change') ?? [];
  return events[events.length - 1]?.[0] as RichTextState;
};
/** The accessible names of the bar's tools, in order. */
const namesOf = (wrapper: Wrapper): (string | undefined)[] => wrapper.findAll('[role="toolbar"] [data-tool]').map((button) => button.attributes('aria-label'));
/** The words of the items of the open ⋯ menu. */
const menuOf = (wrapper: Wrapper): string[] => wrapper.findAll('[data-part="more-menu"] [data-tool]').map((item) => item.text());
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
  afterEach(() => vi.unstubAllGlobals()); // a failing case never leaves its ResizeObserver to the next

  it('is a labelled multi-line text box over a labelled bar of named icon tools, in the same frame', async () => {
    const wrapper = make();
    await flushPromises();
    const field = wrapper.get('[role="textbox"]');
    expect(field.attributes()).toMatchObject({ 'aria-multiline': 'true', 'aria-labelledby': 'label', contenteditable: 'true' });
    const bar = wrapper.get('[role="toolbar"]');
    expect(bar.attributes('aria-label')).toBe('Barra del editor');
    const frame = wrapper.get('[data-part="rich-frame"]').element;
    expect(frame.contains(field.element) && frame.contains(bar.element)).toBe(true);
    expect(field.element.compareDocumentPosition(bar.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // the text on top, the bar under it
    expect(frame.contains(wrapper.get('[data-part="markdown-counter"]').element)).toBe(false);
    expect(namesOf(wrapper)).toEqual(['Formato del texto', 'Enlace', 'Emoji']);
    expect(wrapper.get('[data-tool="format"]').attributes('aria-pressed')).toBe('false');
    wrapper.unmount();
  });

  it('holds what its parent attaches inside the frame above the bar, and its send button at the end of the bar', async () => {
    const wrapper = mount(RichTextEditor, {
      props: { labelledby: 'label', imageSource: () => undefined },
      slots: { attachments: '<ul data-part="chips"><li>informe.pdf</li></ul>', send: '<button type="submit" data-part="send">Enviar</button>' },
      attachTo: document.body,
    });
    await flushPromises();
    const frame = wrapper.get('[data-part="rich-frame"]').element;
    const chips = wrapper.get('[data-part="chips"]').element;
    const bar = wrapper.get('[role="toolbar"]').element;
    expect(frame.contains(chips)).toBe(true);
    expect(chips.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.lastElementChild?.contains(wrapper.get('[data-part="send"]').element)).toBe(true);
    wrapper.unmount();
  });

  it('attaches through its parent when it is given `attach`, its attach tool named for that', async () => {
    const attach = vi.fn();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const wrapper = make({ upload: vi.fn(), attach });
    await flushPromises();
    const tool = wrapper.get('[data-tool="file"]');
    expect(tool.attributes('aria-label')).toBe('Adjuntar archivos');
    await tool.trigger('click');
    expect(attach).toHaveBeenCalledOnce();
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
    wrapper.unmount();
  });

  it('takes files dropped anywhere on its frame through its parent, and shows where they land while they are dragged over it', async () => {
    const dropped = vi.fn();
    const wrapper = make({ upload: vi.fn(), attach: vi.fn(), attachDropped: dropped });
    await flushPromises();
    const frame = wrapper.get('[data-part="rich-frame"]');
    const file = new File(['pdf'], 'informe.pdf');
    await frame.trigger('dragover', { dataTransfer: { types: ['Files'], files: [] } });
    expect(frame.classes()).toContain('rich__frame--dropping');
    await wrapper.get('[role="toolbar"]').trigger('drop', { dataTransfer: { types: ['Files'], files: [file] } });
    expect(dropped).toHaveBeenCalledWith([file]);
    expect(frame.classes()).not.toContain('rich__frame--dropping');
    wrapper.unmount();
  });

  it('disables its attach tool with the reason its parent gives, when the draft cannot take another file', async () => {
    const attach = vi.fn();
    const wrapper = make({ upload: vi.fn(), attach, attachBlocked: 'Un mensaje lleva como máximo 10 archivos.' });
    await flushPromises();
    const tool = wrapper.get('[data-tool="file"]');
    expect(tool.attributes('disabled')).toBeDefined();
    expect(tool.attributes('title')).toBe('Un mensaje lleva como máximo 10 archivos.');
    expect(document.getElementById(tool.attributes('aria-describedby') ?? '')?.textContent).toBe('Un mensaje lleva como máximo 10 archivos.');
    await wrapper.setProps({ attachBlocked: undefined });
    expect(wrapper.get('[data-tool="file"]').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('switches the bar to the formatting tools with Aa, keeping the rest in ⋯, and back to the insert tools', async () => {
    const wrapper = make();
    await flushPromises();
    await wrapper.get('[data-tool="format"]').trigger('click');
    expect(wrapper.get('[data-tool="format"]').attributes('aria-pressed')).toBe('true');
    expect(namesOf(wrapper)).toEqual(['Formato del texto', 'Negrita', 'Cursiva', 'Lista con viñetas', 'Lista numerada', 'Más herramientas']);
    expect(wrapper.get('[data-tool="bold"]').attributes('aria-pressed')).toBe('false');
    await wrapper.get('[data-tool="more"]').trigger('click');
    expect(wrapper.get('[data-tool="more"]').attributes('aria-expanded')).toBe('true');
    expect(menuOf(wrapper)).toEqual(['Título 1', 'Título 2', 'Título 3', 'Subrayado', 'Tachado', 'Cita', 'Código', 'Bloque de código']);
    await wrapper.get('[data-tool="format"]').trigger('click');
    expect(namesOf(wrapper)).toEqual(['Formato del texto', 'Enlace', 'Emoji']);
    expect(wrapper.find('[data-part="more-menu"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('draws the bar on its first paint, the same bar it keeps once the editor exists', async () => {
    const wrapper = make({ upload: vi.fn() });
    const first = namesOf(wrapper);
    expect(first).toEqual(['Formato del texto', 'Enlace', 'Emoji', 'Imagen', 'Archivo', 'Texto alternativo']);
    await flushPromises();
    expect(namesOf(wrapper)).toEqual(first);
    wrapper.unmount();
  });

  it('puts the tools that do not fit the width of its bar in ⋯, never in a second row', async () => {
    const resized: ((entries: { contentRect: { width: number } }[]) => void)[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        resized.push(callback);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    });
    const wrapper = make({ upload: vi.fn() });
    await flushPromises();
    for (const callback of resized) callback([{ contentRect: { width: 3 * 32 + 3 * 4 + 32 } }]); // three tools and ⋯
    await flushPromises();
    expect(namesOf(wrapper)).toEqual(['Formato del texto', 'Enlace', 'Emoji', 'Imagen', 'Más herramientas']);
    await wrapper.get('[data-tool="more"]').trigger('click');
    expect(menuOf(wrapper)).toEqual(['Archivo', 'Texto alternativo']);
    wrapper.unmount();
  });

  it('runs a tool without scrolling the page to the text', async () => {
    const wrapper = make();
    await flushPromises();
    const editor = editorOf(wrapper);
    type(editor, 'Hola');
    const dispatch = vi.spyOn(editor.view, 'dispatch');
    await wrapper.get('[data-tool="format"]').trigger('click');
    await wrapper.get('[data-tool="bold"]').trigger('click');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(dispatch).toHaveBeenCalled();
    expect(dispatch.mock.calls.some(([transaction]) => transaction.scrolledIntoView)).toBe(false);
    wrapper.unmount();
  });

  it('offers only the heading levels of its surface, and images and files only when it can upload them', async () => {
    const wrapper = make({ headingLevels: [2, 3], upload: vi.fn() });
    await flushPromises();
    expect(wrapper.find('[data-tool="image"]').exists()).toBe(true);
    expect(wrapper.find('[data-tool="file"]').exists()).toBe(true);
    await wrapper.get('[data-tool="format"]').trigger('click');
    await wrapper.get('[data-tool="more"]').trigger('click');
    expect(wrapper.findAll('[data-tool^="h"]').map((button) => button.attributes('data-tool'))).toEqual(['h2', 'h3']);
    wrapper.unmount();
  });

  it('writes what the agent formats as markdown of the subset, never asking them to type it', async () => {
    const wrapper = make();
    await flushPromises();
    const editor = editorOf(wrapper);
    type(editor, 'Hola Jane');
    editor.commands.setTextSelection({ from: 6, to: 10 });
    await wrapper.get('[data-tool="format"]').trigger('click');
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

  it.each([
    ['link', 'link-form', 'link-url'],
    ['emoji', 'emoji-picker', 'emoji-search'],
  ])('opens the %s panel over the text from the bar, out of the flow, and Escape gives the focus back to its tool', async (tool, part, first) => {
    const wrapper = make();
    await flushPromises();
    await wrapper.get(`[data-tool="${tool}"]`).trigger('click');
    await flushPromises();
    const panel = wrapper.get(`[data-part="${part}"]`);
    const dock = wrapper.get('[data-part="rich-dock"]').element;
    expect(dock.contains(panel.element)).toBe(true); // it hangs from the bar, inside the frame, never between the bar and the text
    expect(panel.classes()).toContain('rich__pop');
    expect(document.activeElement).toBe(wrapper.get(`[data-part="${first}"]`).element);
    await wrapper.get(`[data-part="${first}"]`).trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find(`[data-part="${part}"]`).exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get(`[data-tool="${tool}"]`).element);
    wrapper.unmount();
  });

  it('gives the focus back to ⋯ when the tool that opened a panel lives in it', async () => {
    const resized: ((entries: { contentRect: { width: number } }[]) => void)[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        resized.push(callback);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    });
    const wrapper = make({ upload: vi.fn() });
    await flushPromises();
    for (const callback of resized) callback([{ contentRect: { width: 32 + 4 + 32 } }]); // the link and ⋯
    await flushPromises();
    await wrapper.get('[data-tool="more"]').trigger('click');
    await wrapper.get('[data-part="more-menu"] [data-tool="emoji"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-part="emoji-search"]').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('[data-part="emoji-picker"]').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get('[data-tool="more"]').element);
    wrapper.unmount();
  });

  it('closes an open panel when the agent presses outside the editor', async () => {
    const wrapper = make();
    await flushPromises();
    await wrapper.get('[data-tool="link"]').trigger('click');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('[data-part="link-form"]').exists()).toBe(false);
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

  // ADR-0108 §8: what an agent copies from a message shown in the panel carries the panel's redirect page, which the customer cannot open.
  it('says a link copied from the panel with the address its redirect page leads to', async () => {
    // The panel is served over https; happy-dom starts on http://localhost, whose links the editor refuses.
    const page = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;
    const before = window.location.href;
    page.setURL('https://desk.example.com/inbox');
    onTestFinished(() => page.setURL(before));
    const wrapper = make();
    const target = 'https://calendar.example.com/appointments/AcZ-1';
    const redirect = `https://desk.example.com/redirect?url=${encodeURIComponent(target)}`;
    editorOf(wrapper).commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Agenda', marks: [{ type: 'link', attrs: { href: redirect } }] }] }] }, { emitUpdate: true });
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe(`[Agenda](${target})`);
    wrapper.unmount();
  });

  // ADR-0087 §5-§6: a saved signature or quick reply opens in the editor with its formatting, and the page does not jump to it.
  it('starts with the content it is given, says it in its first change, and leaves the focus where it was', async () => {
    const wrapper = make({ content: contentOfMarkdown('**Ana** · *Soporte*') });
    await created(wrapper);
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
    expect(wrapper.findAll('[role="toolbar"] [data-tool]').every((tool) => tool.attributes('disabled') !== undefined)).toBe(true);
    wrapper.unmount();
  });
});

describe('the editor as a sheet (an article of Dojo, board Editor-B)', () => {
  const sheet = (props: Record<string, unknown> = {}) =>
    mount(RichTextEditor, { props: { labelledby: 'label', imageSource: () => undefined, layout: 'sheet', ...props }, slots: { heading: '<input data-part="heading">', foot: '<p data-part="foot">pie</p>' }, attachTo: document.body });

  it('has its bar first, above the heading and the text, with no frame of formats to switch', async () => {
    const wrapper = sheet();
    await flushPromises();
    const bar = wrapper.get('[role="toolbar"]').element;
    const follows = (element: Element): boolean => (bar.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(['[data-part="heading"]', '[role="textbox"]', '[data-part="foot"]'].map((selector) => follows(wrapper.get(selector).element))).toEqual([true, true, true]);
    expect(namesOf(wrapper)).toEqual(['Estilo', 'Negrita', 'Cursiva', 'Enlace', 'Lista con viñetas', 'Lista numerada', 'Más herramientas']);
    wrapper.unmount();
  });

  it('chooses normal text or a heading from «Estilo», and keeps the rest in «Más»', async () => {
    const wrapper = sheet({ content: contentOfMarkdown('Hola') });
    await flushPromises();
    await created(wrapper);
    await wrapper.get('[data-tool="style"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-part="tool-menu"] [data-tool]').map((item) => item.text())).toEqual(['Texto normal', 'Título 1', 'Título 2', 'Título 3']);
    await wrapper.get('[data-part="tool-menu"] [data-tool="h2"]').trigger('click');
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe('## Hola');
    await wrapper.get('[data-tool="style"]').trigger('click');
    await wrapper.get('[data-part="tool-menu"] [data-tool="paragraph"]').trigger('click');
    await flushPromises();
    expect(lastState(wrapper).markdown).toBe('Hola');
    await wrapper.get('[data-tool="more"]').trigger('click');
    await flushPromises();
    expect(menuOf(wrapper)).toEqual(['Subrayado', 'Tachado', 'Cita', 'Código', 'Bloque de código', 'Emoji']);
    wrapper.unmount();
  });

  it('says where to write while it is empty, and counts only when the limit is near', async () => {
    const wrapper = sheet({ placeholder: 'Escribe aquí.', max: 20 });
    await flushPromises();
    await created(wrapper);
    await flushPromises();
    expect(wrapper.get('[data-part="rich-placeholder"]').text()).toBe('Escribe aquí.');
    expect(wrapper.get('[role="textbox"]').attributes('aria-placeholder')).toBe('Escribe aquí.');
    expect(wrapper.get('[data-part="markdown-counter"]').isVisible()).toBe(false);
    type(editorOf(wrapper), 'x'.repeat(18));
    await flushPromises();
    expect(wrapper.find('[data-part="rich-placeholder"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="markdown-counter"]').isVisible()).toBe(true);
    wrapper.unmount();
  });
});
