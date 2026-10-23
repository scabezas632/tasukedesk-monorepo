import type { RenderedCannedResponse, RenderedCannedResponseSkippedItem } from '@tasuke/sdk';
import { computed, nextTick, ref } from 'vue';
import type { Ref } from 'vue';
import { insertAt, shortcutAt } from '../utils/quick-reply-picker';
import type { ShortcutToken } from '../utils/quick-reply-picker';

/** What the picker of a composer exposes to it: its keys while the text field keeps the focus. */
export interface QuickReplyPickerHandle {
  onKey: (event: KeyboardEvent) => boolean;
}

/**
 * A composer's side of the quick reply picker (ADR-0078 §6): its button opens and closes it, a `/` and a shortcut typed at the start of a word open it filtered by what follows the
 * slash (`/` alone lists them all), and a chosen reply's text goes where the caret was, in place of the `/shortcut` when it was typed. The text stays the agent's to edit; nothing
 * is sent. The files the reply could not bring are kept in `skipped` until the next insertion or `reset()`.
 *
 * `field` is the text area of the composer; `body` its text. The composer passes its text area's `input`, `click` and `keyup` to `track()`, and its `keydown` to `onKey()` first.
 */
export function useQuickReplyDraft(body: Ref<string>, field: Readonly<Ref<HTMLTextAreaElement | null | undefined>>, picker: Readonly<Ref<QuickReplyPickerHandle | null | undefined>>) {
  /** `menu`: opened from its button; `shortcut`: opened by a `/shortcut` in the text. */
  const mode = ref<'menu' | 'shortcut'>();
  const token = ref<ShortcutToken>();
  const skipped = ref<RenderedCannedResponseSkippedItem[]>([]);
  const highlighted = ref<string>();
  /** Where a shortcut the agent closed with Escape starts: it does not open again until the caret leaves it. */
  let dismissed: number | undefined;

  const query = computed(() => (mode.value === 'shortcut' ? token.value?.query : undefined));

  function track(): void {
    const element = field.value;
    if (element === null || element === undefined) return;
    const found = element.selectionStart === element.selectionEnd ? shortcutAt(element.value, element.selectionStart) : undefined;
    if (found === undefined || found.start !== dismissed) dismissed = undefined;
    token.value = found !== undefined && dismissed === undefined ? found : undefined;
    if (token.value !== undefined) mode.value = 'shortcut';
    else if (mode.value === 'shortcut') mode.value = undefined;
  }

  function close(): void {
    if (mode.value === 'shortcut') dismissed = token.value?.start;
    const fromMenu = mode.value === 'menu';
    mode.value = undefined;
    token.value = undefined;
    highlighted.value = undefined;
    if (fromMenu) field.value?.focus();
  }

  function toggle(): void {
    if (mode.value === 'menu') close();
    else {
      token.value = undefined;
      mode.value = 'menu';
    }
  }

  /** The composer's keydown: `true` when the picker took the key. */
  function onKey(event: KeyboardEvent): boolean {
    return mode.value === 'shortcut' && (picker.value?.onKey(event) ?? false);
  }

  /** Puts a rendered reply's text in the draft and the caret after it. */
  function insert(rendered: RenderedCannedResponse): void {
    const element = field.value;
    const end = body.value.length;
    const range = token.value ?? { start: element?.selectionStart ?? end, end: element?.selectionEnd ?? end };
    const next = insertAt(body.value, range.start, range.end, rendered.text);
    body.value = next.text;
    skipped.value = [...rendered.skipped];
    mode.value = undefined;
    token.value = undefined;
    highlighted.value = undefined;
    dismissed = undefined;
    void nextTick(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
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
