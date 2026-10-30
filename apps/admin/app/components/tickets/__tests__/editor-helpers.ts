import { flushPromises } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import RichTextEditor from '../../editor/RichTextEditor.vue';
import { contentOfPlainText } from '../../../utils/rich-text';

/** A mounted composer, or the part of a page that holds one. */
type Host = Pick<VueWrapper, 'get'> | Pick<DOMWrapper<Element>, 'get' | 'findComponent'>;

/** The TipTap editor of a composer, through the handle its `RichTextEditor` exposes. */
export const editorOf = (host: Host): Editor => ((host as unknown as VueWrapper).findComponent(RichTextEditor).vm as unknown as { editor: Editor }).editor;

/** The composer's text box (the editor's content-editable element). */
export const fieldOf = (host: Host) => host.get('[role="textbox"]');

/** What the agent sees in the text, line breaks as `\n`. */
export const textOf = (host: Host): string => editorOf(host).getText({ blockSeparator: '\n' });

/** Puts `text` in the editor as the agent would have typed it (literal text), the caret at its end or `caret` characters into its first line. */
export async function write(host: Host, text: string, caret?: number): Promise<void> {
  await flushPromises();
  const editor = editorOf(host);
  editor.commands.setContent(contentOfPlainText(text), { emitUpdate: true });
  if (caret === undefined) editor.commands.focus('end');
  else editor.commands.setTextSelection(1 + caret);
  await flushPromises();
}

/** A key pressed in the text box, as the editor's view receives it. */
export async function press(host: Host, key: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean } = {}): Promise<void> {
  const editor = editorOf(host);
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers });
  editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, event));
  await flushPromises();
}
