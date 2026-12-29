// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArticleActions } from '../../../utils/articles';
import { contentOfArticle } from '../../../utils/article-text';
import type { RichTextState } from '../../../utils/rich-text';
import RichTextEditor from '../../editor/RichTextEditor.vue';
import ArticleText from '../ArticleText.vue';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const TABLE = '| Plan | Trae |\n| --- | --- |\n| Básico | uno |';

let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});
const uploadImage = vi.fn<ArticleActions['uploadImage']>(() => Promise.resolve({ ok: true, id: IMAGE }));

async function open(text = '', props: { videos?: boolean; noVideo?: string } = {}) {
  uploadImage.mockClear();
  vi.stubGlobal('useApi', () => () => Promise.reject(new Error('not asked for')));
  const wrapper = mount(ArticleText, { props: { productId: 'p1', labelledby: 'label', content: contentOfArticle(text), actions: { uploadImage }, ...props }, attachTo: document.body });
  mounted.push(wrapper);
  await settle();
  const { editor } = wrapper.findComponent(RichTextEditor).vm as unknown as { editor: Editor };
  return { wrapper, editor, written: (): string => ((wrapper.emitted('change') ?? []).at(-1)?.[0] as RichTextState).markdown };
}
type Opened = Awaited<ReturnType<typeof open>>;
/** The editor opens on the next task, and tells the bar what changed two frames later. */
const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  await flushPromises();
};
/** Puts the caret at the end of the block or cell that says `words`. */
const caretIn = async ({ editor }: Opened, words: string): Promise<void> => {
  let at = -1;
  editor.state.doc.descendants((node, position) => {
    if (node.isTextblock && node.textContent === words) at = position + 1 + node.content.size;
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  await settle();
};
const press = ({ editor }: Opened, key: string, shiftKey = false): boolean =>
  editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, new KeyboardEvent('keydown', { key, shiftKey }))) === true;
const tool = async ({ wrapper }: Opened, key: string): Promise<void> => {
  const inBar = wrapper.find(`[role="toolbar"] [data-tool="${key}"]`);
  if (inBar.exists()) await inBar.trigger('click');
  else {
    if (!wrapper.find('[role="menu"]').exists()) await wrapper.get('[data-tool="more"]').trigger('click');
    if (!wrapper.find(`[role="menu"] [data-tool="${key}"]`).exists()) await wrapper.get(`[data-tool="${key.startsWith('callout-') ? 'callout' : 'more'}"]`).trigger('click');
    await wrapper.get(`[role="menu"] [data-tool="${key}"]`).trigger('click');
  }
  await settle();
};
const type = ({ editor }: Opened, words: string): void => editor.view.dispatch(editor.state.tr.insertText(words));
const paste = async ({ editor }: Opened, html: string): Promise<void> => {
  editor.view.pasteHTML(html);
  await settle();
};

describe('the field of the text of an article (ADR-0170 §1)', () => {
  it('opens and writes back tables, callouts and images as they were', async () => {
    const text = `# Pasos\n\n${TABLE}\n\n> [!TIP]\n> Guarda antes.\n\n![El menú](attachment:${IMAGE})`;
    const { wrapper, written } = await open(text);
    expect(written()).toBe(text);
    expect(wrapper.get('[data-callout="TIP"] .article-callout__mark').text()).toBe('Consejo');
    expect(wrapper.get('img.rich__image').attributes('src')).toBe(`/api/knowledge/products/p1/images/${IMAGE}`);
    expect(wrapper.findAll('[role="toolbar"] [data-tool]').map((button) => button.attributes('data-tool'))).toEqual(['style', 'bold', 'italic', 'link', 'bulletList', 'orderedList', 'image', 'table', 'callout', 'more']); // no files
  });

  it('takes a GIF, which can be paused right there without leaving the text nor changing it (ADR-0179 §9)', async () => {
    const text = `![El menú](attachment:${IMAGE})`;
    const opened = await open(text);
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(new Blob(['RIFF0000WEBPVP8X', new Uint8Array([10, 0, 0, 0, 0x02, 0, 0, 0])]))));
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width: 640, height: 360, close: () => undefined }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['first frame'])));
    await opened.wrapper.get('img.rich__image').trigger('load');
    await settle();
    const icon = opened.wrapper.get('[data-part="article-image-motion"] svg');
    const pressed = vi.spyOn(opened.editor.view.dom.ownerDocument, 'elementFromPoint');
    await icon.trigger('mousedown', { button: 0 });
    expect(pressed).not.toHaveBeenCalled(); // the text does not look for what was pressed: it would select the image
    await icon.trigger('click');
    expect(opened.wrapper.find('[data-part="article-image-still"]').exists()).toBe(true);
    expect(opened.wrapper.emitted('change')?.at(-1)).toMatchObject([{ markdown: text }]);
    expect(opened.editor.getHTML()).toBe(`<p><img data-attachment-id="${IMAGE}" src="/api/knowledge/products/p1/images/${IMAGE}" alt="El menú" class="rich__image"></p>`);
    vi.restoreAllMocks();
    expect(opened.wrapper.get('input[type="file"]').attributes('accept')).toContain('image/gif');
  });

  it('says an image that cannot be shown by its words, and keeps it in the text', async () => {
    const text = `![El menú](attachment:${IMAGE})`;
    const opened = await open(text);
    await opened.wrapper.get('img.rich__image').trigger('error');
    await settle();
    expect([opened.wrapper.find('img.rich__image').exists(), opened.wrapper.get('.rich__image-label').text(), opened.written()]).toEqual([false, '[imagen: El menú]', text]);
  });

  describe('a table', () => {
    it('goes in on the empty line the caret is on, or after the block it is in, with its caret in the first cell', async () => {
      const opened = await open();
      await tool(opened, 'table');
      type(opened, 'Plan');
      await settle();
      expect(opened.written()).toBe('| Plan |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |');
      const after = await open('- uno\n- dos');
      await caretIn(after, 'uno');
      await tool(after, 'table');
      expect(after.written()).toMatch(/^- uno\n- dos\n\n\| {2}\|/);
    });

    it('grows and shrinks from its menu, and the last row takes it all away', async () => {
      const opened = await open(TABLE);
      await caretIn(opened, 'Básico');
      const button = opened.wrapper.get('[data-tool="table"]');
      expect(button.attributes()).toMatchObject({ 'aria-label': 'Cambiar la tabla', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
      await button.trigger('click');
      expect(opened.wrapper.findAll('[data-part="tool-menu"] [role="menuitem"]').map((item) => item.text())).toEqual(['Añadir fila debajo', 'Añadir columna a la derecha', 'Quitar fila', 'Quitar columna', 'Quitar tabla']);
      await tool(opened, 'rowAfter');
      expect(opened.written()).toBe(`${TABLE}\n|  |  |`);
      await tool(opened, 'table');
      await tool(opened, 'columnAfter');
      expect(opened.written()).toBe('| Plan |  | Trae |\n| --- | --- | --- |\n| Básico |  | uno |\n|  |  |  |');
      await tool(opened, 'table');
      await tool(opened, 'deleteColumn');
      expect(opened.written()).toBe('|  | Trae |\n| --- | --- |\n|  | uno |\n|  |  |');
      for (let rows = 3; rows > 0; rows -= 1) {
        await tool(opened, 'table');
        await tool(opened, 'deleteRow');
      }
      expect(opened.written()).toBe('');
    });

    it('stops at eight columns and says why', async () => {
      const opened = await open(`| ${Array.from({ length: 8 }, (_, index) => `c${String(index)}`).join(' | ')} |\n|${' --- |'.repeat(8)}`);
      await caretIn(opened, 'c0');
      await opened.wrapper.get('[data-tool="table"]').trigger('click');
      const add = opened.wrapper.get('[data-tool="columnAfter"]');
      expect(add.attributes('disabled')).toBeDefined();
      expect(add.attributes('title')).toBe('Una tabla tiene como máximo 8 columnas.');
    });

    it('moves with Tab, which adds a row at the end, and with Enter, which leaves it from the last row', async () => {
      const opened = await open(TABLE);
      await caretIn(opened, 'Plan');
      expect(press(opened, 'Tab')).toBe(true);
      expect(opened.editor.state.selection.$from.parent.textContent).toBe('Trae');
      expect(press(opened, 'Tab', true)).toBe(true);
      expect(opened.editor.state.selection.$from.parent.textContent).toBe('Plan');
      expect(press(opened, 'Enter')).toBe(true);
      expect(opened.editor.state.selection.$from.parent.textContent).toBe('Básico');
      await caretIn(opened, 'uno');
      press(opened, 'Tab');
      type(opened, 'Pro');
      await settle();
      expect(opened.written()).toBe(`${TABLE}\n| Pro |  |`);
      expect(press(opened, 'Enter')).toBe(true);
      type(opened, 'sigue');
      await settle();
      expect(opened.written()).toBe(`${TABLE}\n| Pro |  |\n\nsigue`);
    });

    it('keeps each cell apart: nothing joins them, no block format applies in them, and a paste stays on their line', async () => {
      const opened = await open(TABLE);
      await caretIn(opened, 'uno');
      const { editor } = opened;
      editor.commands.setTextSelection(editor.state.selection.$from.start());
      expect(press(opened, 'Backspace')).toBe(true);
      expect(opened.wrapper.get('[data-tool="bulletList"]').attributes('disabled')).toBeDefined();
      expect(opened.wrapper.get('[data-tool="bold"]').attributes('disabled')).toBeUndefined();
      await caretIn(opened, 'uno');
      type(opened, ' ');
      await paste(opened, '<p>dos</p><ul><li><b>tres</b></li><li>cuatro</li></ul>');
      expect(opened.written()).toBe('| Plan | Trae |\n| --- | --- |\n| Básico | uno dos **tres** cuatro |');
    });

    it('comes in whole from a page or a spreadsheet, without its merged cells', async () => {
      const opened = await open();
      await paste(opened, '<table><tr><th colspan="2">Plan</th></tr><tr><td><p>a</p><p>b</p></td><td>c</td></tr></table>');
      expect(opened.written()).toBe('| Plan |  |\n| --- | --- |\n| a b | c |');
    });
  });

  describe('a callout', () => {
    it('is made of the line the caret is on, changes its kind, and goes back to plain text', async () => {
      const opened = await open('Guarda antes.\n\nfin');
      await caretIn(opened, 'Guarda antes.');
      await tool(opened, 'callout-note');
      expect(opened.written()).toBe('> [!NOTE]\n> Guarda antes.\n\nfin');
      await opened.wrapper.get('[data-tool="callout"]').trigger('click');
      expect(opened.wrapper.findAll('[role="menuitemcheckbox"][aria-checked="true"]').map((item) => item.text())).toEqual(['Aviso: nota']);
      await tool(opened, 'callout-warning');
      expect(opened.written()).toBe('> [!WARNING]\n> Guarda antes.\n\nfin');
      await tool(opened, 'callout-warning');
      expect(opened.written()).toBe('Guarda antes.\n\nfin');
    });

    it('is left with Enter from its empty last line, and what is typed right after choosing it goes in it', async () => {
      const opened = await open('Guarda');
      await caretIn(opened, 'Guarda');
      await opened.wrapper.get('[data-tool="callout"]').trigger('click');
      await opened.wrapper.get('[data-tool="callout-tip"]').trigger('click');
      expect(document.activeElement).toBe(opened.editor.view.dom);
      press(opened, 'Enter');
      press(opened, 'Enter');
      type(opened, 'fin');
      await settle();
      expect(opened.written()).toBe('> [!TIP]\n> Guarda\n\nfin');
    });

    it('is not offered in a table', async () => {
      const opened = await open(TABLE);
      await caretIn(opened, 'uno');
      await opened.wrapper.get('[data-tool="callout"]').trigger('click');
      expect(opened.wrapper.get('[data-tool="callout-note"]').attributes('disabled')).toBeDefined();
    });
  });

  describe('an image', () => {
    const choose = async ({ wrapper }: Opened, ...files: File[]): Promise<void> => {
      const input = wrapper.get<HTMLInputElement>('[data-part="rich-image-input"]');
      Object.defineProperty(input.element, 'files', { value: files, configurable: true });
      await input.trigger('change');
      await settle();
    };

    it('goes up for the product and into the text, and its words are asked for at once', async () => {
      const opened = await open('Mira:');
      const file = new File(['x'], 'IMG_2034.png', { type: 'image/png' });
      await choose(opened, file);
      expect(uploadImage).toHaveBeenCalledExactlyOnceWith('p1', file);
      const words = opened.wrapper.get<HTMLInputElement>('[data-part="image-alt-text"]');
      expect(words.element.value).toBe('IMG_2034');
      await words.setValue('El menú abierto');
      await opened.wrapper.get('[data-part="image-alt-form"]').trigger('submit');
      await settle();
      expect(opened.written()).toContain(`![El menú abierto](attachment:${IMAGE})`);
    });

    it('says why one was refused, and keeps the text', async () => {
      const opened = await open('Mira:');
      uploadImage.mockResolvedValueOnce({ ok: false, code: 'ARTICLE_IMAGE_TOO_LARGE' });
      await choose(opened, new File(['x'], 'a.png', { type: 'image/png' }));
      expect(opened.wrapper.get('[data-part="article-file-error"]').text()).toBe('La imagen pesa demasiado: hasta 5 MB.');
      expect(opened.written()).toBe('Mira:');
    });

    it('says it is going up while it does', async () => {
      const opened = await open();
      let arrive: (outcome: { ok: true; id: string }) => void = () => undefined;
      uploadImage.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
      await choose(opened, new File(['x'], 'a.png', { type: 'image/png' }));
      expect(opened.wrapper.get('[data-part="article-image-uploading"]').text()).toBe('Subiendo la imagen…');
      arrive({ ok: true, id: IMAGE });
      await settle();
      expect(opened.wrapper.get('[data-part="article-image-uploading"]').text()).toBe('');
    });

    it('is still refused by its type where the installation keeps no videos', async () => {
      const opened = await open('Mira:');
      const film = new File(['x'], 'a.mp4', { type: 'video/mp4' });
      await choose(opened, film);
      expect(uploadImage).toHaveBeenCalledExactlyOnceWith('p1', film);
      expect(opened.wrapper.emitted('video')).toBeUndefined();
    });

    it('drops the images of other pages with words that fit an article', async () => {
      const opened = await open();
      const event = { clipboardData: { files: [], getData: (kind: string) => (kind === 'text/html' ? '<img src="https://example.com/a.png">' : '') }, preventDefault: vi.fn() } as unknown as ClipboardEvent;
      opened.editor.view.someProp('handlePaste', (handler) => handler(opened.editor.view, event, Slice.empty));
      await flushPromises();
      expect(opened.wrapper.get('[data-part="remote-image-dropped"]').text()).toContain('súbela desde tu equipo');
    });
  });

  describe('a video (ADR-0179 §4)', () => {
    const film = (name = 'demo.mp4', type = 'video/mp4'): File => new File(['x'], name, { type });
    const drop = async ({ editor }: Opened, ...files: File[]): Promise<void> => {
      const event = { dataTransfer: { files, getData: () => '' }, clientX: 0, clientY: 0, preventDefault: vi.fn() } as unknown as DragEvent;
      vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 1, inside: 0 });
      editor.view.someProp('handleDrop', (handler) => handler(editor.view, event, Slice.empty, false));
      await settle();
    };
    const problem = ({ wrapper }: Opened) => wrapper.find('[data-part="article-file-error"]');

    it('is no tool of the text: it goes over it', async () => {
      const opened = await open('', { videos: true });
      expect(opened.wrapper.findAll('[role="toolbar"] [data-tool]').map((button) => button.attributes('data-tool'))).toEqual(['style', 'bold', 'italic', 'link', 'bulletList', 'orderedList', 'image', 'table', 'callout', 'more']);
    });

    it('is handed over when it is dropped or pasted on the text, which stays as it was; an image still goes up by itself', async () => {
      const [dropped, pasted] = [film('b.mkv', ''), film('c.mov', 'video/quicktime')];
      const first = await open('uno', { videos: true });
      const image = new File(['x'], 'a.png', { type: 'image/png' });
      await drop(first, dropped, image);
      expect(first.wrapper.emitted('video')).toEqual([[dropped]]);
      expect(uploadImage).toHaveBeenCalledExactlyOnceWith('p1', image);
      const second = await open('uno', { videos: true });
      const event = { clipboardData: { files: [pasted], getData: () => '' }, preventDefault: vi.fn() } as unknown as ClipboardEvent;
      second.editor.view.someProp('handlePaste', (handler) => handler(second.editor.view, event, Slice.empty));
      await settle();
      expect(second.wrapper.emitted('video')).toEqual([[pasted]]);
      expect(uploadImage).not.toHaveBeenCalled();
      expect(second.written()).toBe('uno');
    });

    it('is only one: the rest, and one that cannot be taken now, are said under the text', async () => {
      const two = await open('uno', { videos: true });
      await drop(two, film('a.mp4'), film('b.mp4'));
      expect(two.wrapper.emitted('video')).toHaveLength(1);
      expect(problem(two).text()).toBe('Un artículo lleva un solo video.');
      const taken = await open('uno', { videos: true, noVideo: 'El artículo ya tiene un video.' });
      await drop(taken, film());
      expect(taken.wrapper.emitted('video')).toBeUndefined();
      expect(problem(taken).text()).toBe('El artículo ya tiene un video.');
    });
  });
});
