import type { RenderedCannedResponse, RenderedCannedResponseSkippedItem } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';
import { computed, ref } from 'vue';
import type { Ref } from 'vue';
import { contentOfMarkdown } from '../utils/rich-text';
import type { ContentOptions } from '../utils/rich-text';
import { shortcutAt } from '../utils/quick-reply-picker';
import type { ShortcutToken } from '../utils/quick-reply-picker';
import type { QuickReplyPickerHandle } from './useQuickReplyDraft';

/** What a composer's visual editor (`RichTextEditor`) exposes to the quick reply picker. */
export interface RichTextHandle {
  focus: () => void;
  /** The text block the caret is in up to the caret (one character per position) and where it starts in the document; `undefined` with a selection. */
  textBeforeCaret: () => { text: string; caret: number; start: number } | undefined;
  insert: (content: JSONContent, range?: { from: number; to: number }) => void;
}

/**
 * `useQuickReplyDraft` for a composer written in the visual editor (ADR-0080 §6, ADR-0087 §6): the same button, the same `/shortcut` typed at the start of a
 * word, the same keys while the text keeps the focus. A chosen reply's text is markdown of the subset: it goes in at the caret (or in place of the typed
 * `/shortcut`) with its formatting and its inline files, and as literal text when it does not parse. The copies of its files are the composer's to seed.
 *
 * The composer passes the editor's `caret` event to `track()` and its keys to `onKey()` first.
 */
export function useRichQuickReplyDraft(field: Readonly<Ref<RichTextHandle | null | undefined>>, picker: Readonly<Ref<QuickReplyPickerHandle | null | undefined>>, options: ContentOptions = {}) {
  const mode = ref<'menu' | 'shortcut'>();
  /** The typed shortcut, in positions of the editor's document. */
  const token = ref<ShortcutToken>();
  const skipped = ref<RenderedCannedResponseSkippedItem[]>([]);
  const highlighted = ref<string>();
  let dismissed: number | undefined;

  const query = computed(() => (mode.value === 'shortcut' ? token.value?.query : undefined));

  function track(): void {
    const at = field.value?.textBeforeCaret();
    const local = at === undefined ? undefined : shortcutAt(at.text, at.caret);
    const found = at === undefined || local === undefined ? undefined : { start: at.start + local.start, end: at.start + local.end, query: local.query };
    if (found === undefined || found.start !== dismissed) dismissed = undefined;
    token.value = found !== undefined && dismissed === undefined ? found : undefined;
    if (token.value !== undefined) mode.value = 'shortcut';
    else if (mode.value === 'shortcut') mode.value = undefined;
  }

  /** `refocus`: the caret goes back to the text, unless something else opens in its place. */
  function close(refocus = true): void {
    if (mode.value === 'shortcut') dismissed = token.value?.start;
    const fromMenu = mode.value === 'menu';
    mode.value = undefined;
    token.value = undefined;
    highlighted.value = undefined;
    if (fromMenu && refocus) field.value?.focus();
  }

  function toggle(): void {
    if (mode.value === 'menu') close();
    else {
      token.value = undefined;
      mode.value = 'menu';
    }
  }

  function onKey(event: KeyboardEvent): boolean {
    return mode.value === 'shortcut' && (picker.value?.onKey(event) ?? false);
  }

  function insert(rendered: RenderedCannedResponse): void {
    const range = token.value === undefined ? undefined : { from: token.value.start, to: token.value.end };
    mode.value = undefined;
    token.value = undefined;
    highlighted.value = undefined;
    dismissed = undefined;
    skipped.value = [...rendered.skipped];
    field.value?.insert(contentOfMarkdown(rendered.text, options), range);
  }

  function reset(): void {
    mode.value = undefined;
    token.value = undefined;
    highlighted.value = undefined;
    skipped.value = [];
    dismissed = undefined;
  }

  return { mode, query, skipped, highlighted, track, toggle, close, onKey, insert, reset };
}
