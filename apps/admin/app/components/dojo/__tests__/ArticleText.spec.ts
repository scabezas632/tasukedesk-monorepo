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
const VIDEO = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
const TABLE = '| Plan | Trae |\n| --- | --- |\n| Básico | uno |';

let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});
const uploadImage = vi.fn<ArticleActions['uploadImage']>(() => Promise.resolve({ ok: true, id: IMAGE }));

async function open(text = '', props: { videos?: boolean; videoPending?: boolean } = {}) {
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

  describe('a video', () => {
    const block = (title = 'Cómo entrar', id = VIDEO): string => `![${title}](video:${id})`;
    const film = (name = 'demo.mp4', type = 'video/mp4'): File => new File(['x'], name, { type });
    const field = ({ wrapper }: Opened) => wrapper.vm as unknown as { insertVideo(video: { videoId: string; title: string }): boolean };
    const choose = async ({ wrapper }: Opened, file: File): Promise<void> => {
      const input = wrapper.get<HTMLInputElement>('[data-part="article-video-input"]');
      Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
      await input.trigger('change');
      await settle();
    };
    const drop = async ({ editor }: Opened, ...files: File[]): Promise<void> => {
      const event = { dataTransfer: { files, getData: () => '' }, clientX: 0, clientY: 0, preventDefault: vi.fn() } as unknown as DragEvent;
      vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 1, inside: 0 });
      editor.view.someProp('handleDrop', (handler) => handler(editor.view, event, Slice.empty, false));
      await settle();
    };
    const place = ({ wrapper }: Opened) => wrapper.find('[data-part="article-video-place"]');

    it('opens and writes back as it was, with its player, its title to change, and a button to take it out', async () => {
      const opened = await open(`uno\n\n${block()}`);
      expect(opened.written()).toBe(`uno\n\n${block()}`);
      const drawn = opened.wrapper.get('[data-part="article-video-block"]');
      expect(drawn.get('[data-part="article-video-play"]').text()).toBe('Reproducir video');
      const title = drawn.get<HTMLInputElement>('[data-part="article-video-title"] input');
      expect(title.element.value).toBe('Cómo entrar');
      await title.setValue('Cómo salir');
      await settle();
      expect(opened.written()).toBe(`uno\n\n${block('Cómo salir')}`);
      expect(title.attributes('aria-invalid')).toBeUndefined();
      await title.setValue('');
      await settle();
      expect(drawn.text()).toContain('Escribe el título del video.');
      await drawn.get('[data-part="article-video-remove"]').trigger('click');
      await settle();
      expect(opened.written()).toBe('uno');
      expect(opened.wrapper.find('[data-part="article-video-block"]').exists()).toBe(false);
    });

    it('is offered beside the table, only where the installation keeps them', async () => {
      const keys = ({ wrapper }: Opened) => wrapper.findAll('[role="toolbar"] [data-tool]').map((button) => button.attributes('data-tool'));
      expect(keys(await open('', { videos: true }))).toEqual(['style', 'bold', 'italic', 'link', 'bulletList', 'orderedList', 'image', 'video', 'table', 'callout', 'more']);
      expect(keys(await open(''))).not.toContain('video');
    });

    it('is handed over when it is chosen, dropped or pasted; an image still goes up by itself', async () => {
      const [chosen, dropped, pasted] = [film('a.mp4'), film('b.mkv', ''), film('c.mov', 'video/quicktime')];
      const first = await open('uno', { videos: true });
      await choose(first, chosen);
      expect(first.wrapper.emitted('video')).toEqual([[chosen]]);
      const second = await open('uno', { videos: true });
      const image = new File(['x'], 'a.png', { type: 'image/png' });
      await drop(second, dropped, image);
      expect(second.wrapper.emitted('video')).toEqual([[dropped]]);
      expect(uploadImage).toHaveBeenCalledExactlyOnceWith('p1', image);
      const third = await open('uno', { videos: true });
      const event = { clipboardData: { files: [pasted], getData: () => '' }, preventDefault: vi.fn() } as unknown as ClipboardEvent;
      third.editor.view.someProp('handlePaste', (handler) => handler(third.editor.view, event, Slice.empty));
      await settle();
      expect(third.wrapper.emitted('video')).toEqual([[pasted]]);
      expect(uploadImage).not.toHaveBeenCalled();
    });

    it('goes after the block the caret was in, which a line marks while it is on its way, whatever is written meanwhile', async () => {
      const opened = await open('uno\n\ndos', { videos: true });
      await caretIn(opened, 'uno');
      await choose(opened, film());
      await opened.wrapper.setProps({ videoPending: true });
      expect(place(opened).text()).toBe('Aquí irá el video');
      expect(place(opened).element.previousElementSibling?.textContent).toBe('uno');
      type(opened, ' y medio');
      await caretIn(opened, 'dos');
      type(opened, ' y medio');
      expect(field(opened).insertVideo({ videoId: VIDEO, title: 'Cómo entrar' })).toBe(true);
      await settle();
      expect(opened.written()).toBe(`uno y medio\n\n${block()}\n\ndos y medio`);
      expect(place(opened).exists()).toBe(false);
      type(opened, '.');
      await settle();
      expect(opened.written()).toBe(`uno y medio\n\n${block()}\n\ndos y medio.`); // the caret never moved
    });

    it('goes over the empty line the caret is on, which stays to go on writing', async () => {
      const opened = await open('', { videos: true });
      await choose(opened, film());
      field(opened).insertVideo({ videoId: VIDEO, title: 'Cómo entrar' });
      type(opened, 'sigue');
      await settle();
      expect(opened.written()).toBe(`${block()}\n\nsigue`);
    });

    it('goes at the end of a text that was opened again meanwhile, and out of what its place was put in', async () => {
      const again = await open('uno\n\ndos', { videos: true, videoPending: true });
      field(again).insertVideo({ videoId: VIDEO, title: 'Cómo entrar' });
      await settle();
      expect(again.written()).toBe(`uno\n\ndos\n\n${block()}`);
      const wrapped = await open('uno\n\ndos', { videos: true });
      await caretIn(wrapped, 'uno');
      await choose(wrapped, film());
      wrapped.editor.commands.selectAll();
      wrapped.editor.commands.toggleBulletList();
      field(wrapped).insertVideo({ videoId: VIDEO, title: 'Cómo entrar' });
      await settle();
      expect(wrapped.written()).toBe(`- uno\n- dos\n\n${block()}`);
    });

    it('leaves no line behind when it is given up', async () => {
      const opened = await open('uno', { videos: true });
      await choose(opened, film());
      await opened.wrapper.setProps({ videoPending: true });
      expect(place(opened).exists()).toBe(true);
      await opened.wrapper.setProps({ videoPending: false });
      await settle();
      expect(place(opened).exists()).toBe(false);
    });

    it('is one at a time, and ten in an article at most', async () => {
      const busy = await open('uno', { videos: true, videoPending: true });
      expect(busy.wrapper.get('[data-tool="video"]').attributes()).toMatchObject({ disabled: '', title: 'Espera a que termine el video que ya está en camino.' });
      await drop(busy, film());
      expect(busy.wrapper.emitted('video')).toBeUndefined();
      expect(busy.wrapper.get('[data-part="article-file-error"]').text()).toBe('Espera a que termine el video que ya está en camino.');
      const two = await open('uno', { videos: true });
      await drop(two, film('a.mp4'), film('b.mp4'));
      expect(two.wrapper.emitted('video')).toHaveLength(1);
      expect(two.wrapper.get('[data-part="article-file-error"]').text()).toBe('Espera a que termine el video que ya está en camino.');
      const full = await open(Array.from({ length: 10 }, (_, index) => block(`Parte ${String(index)}`)).join('\n\n'), { videos: true });
      expect(full.wrapper.get('[data-tool="video"]').attributes()).toMatchObject({ disabled: '', title: 'Un artículo lleva hasta 10 videos.' });
      await drop(full, film());
      expect(full.wrapper.emitted('video')).toBeUndefined();
      expect(full.wrapper.get('[data-part="article-file-error"]').text()).toBe('Un artículo lleva hasta 10 videos.');
    });

    it('is copied and pasted whole, and stays out of a callout, a list and a table', async () => {
      const opened = await open('fin', { videos: true });
      await paste(opened, `<div data-video="${VIDEO}" data-title="Cómo entrar"></div>`);
      expect(opened.written()).toContain(block());
      const cell = await open(TABLE, { videos: true });
      await caretIn(cell, 'uno');
      await choose(cell, film());
      field(cell).insertVideo({ videoId: VIDEO, title: 'Cómo entrar' });
      await settle();
      expect(cell.written()).toBe(`${TABLE}\n\n${block()}`);
      const odd = await open('fin', { videos: true });
      await paste(odd, '<div data-video="x" data-title="No es un id">palabras</div>');
      expect(odd.written()).not.toContain('video:');
    });
  });
});
