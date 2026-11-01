<script setup lang="ts">
import { MAX_MARKDOWN_MESSAGE_BODY } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue';
import { EDITOR_NODES, INLINE_IMAGE_TYPES, editorMarkdown, emojisMatching, fileOfDataUrl, isAllowedLink, pastedHtmlForSubset, pastedImageSources } from '../../utils/rich-text';
import type { HeadingLevel, RichTextState, UploadedFile } from '../../utils/rich-text';
import { richTextExtensions } from '../../utils/rich-text-extensions';

/**
 * The visual editor of what an agent writes (ADR-0087 §4): one editor for every surface (a reply and an internal note now; the signature and the quick replies
 * reuse it), with the toolbar trimmed per surface (`headingLevels`, and no image or file without `upload`). The agent never types markdown: the editor's
 * document is written to the closed subset (`utils/rich-text.ts`) on every change, and that markdown is what the parent sends, keeps and counts: the counter
 * shows its length against the limit of the API, and `change` says when it is over.
 *
 * Pasted HTML (Gmail, Outlook, Docs) is read through the editor's schema, which keeps only the subset (tables become lines of text); a pasted or dropped image is
 * uploaded as a pending file of the draft (`upload`, the composer's attachment picker) and put where it fell; a remote image in pasted HTML is dropped with a
 * notice and never fetched. Images and files of the draft show through `imageSource`.
 */
const props = withDefaults(
  defineProps<{
    /** The id of the element that names the field (its label). */
    labelledby: string;
    describedby?: string;
    disabled?: boolean;
    /** The heading levels this surface offers (the signature drops level 1). */
    headingLevels?: readonly HeadingLevel[];
    max?: number;
    imageSource: (attachmentId: string) => string | undefined;
    /** Uploads a file as a pending file of the draft; without it the editor offers no image or file. */
    upload?: (file: File) => Promise<UploadedFile | undefined>;
    /** Whether a file belongs to the draft: a pasted reference to any other is dropped (the API would refuse it, ADR-0087 §2). */
    knownAttachment?: (attachmentId: string) => boolean;
    /** The parent's keys first (send, the quick reply picker): `true` when it took the key. */
    keydown?: (event: KeyboardEvent) => boolean;
    /** The listbox the field drives, and its active option (a quick reply picker opened by a shortcut). */
    controls?: string;
    activeDescendant?: string;
    /** The parent says the text is refused (a field it does not know, a refusal of the API): the field says so to assistive technology. */
    invalid?: boolean;
    /** What the field starts with (a saved signature or quick reply, ADR-0087 §5-§6), read once when it is made; the focus stays where it is. */
    content?: JSONContent;
  }>(),
  {
    describedby: undefined,
    disabled: false,
    headingLevels: () => [1, 2, 3],
    max: MAX_MARKDOWN_MESSAGE_BODY,
    upload: undefined,
    knownAttachment: undefined,
    keydown: undefined,
    controls: undefined,
    activeDescendant: undefined,
    content: undefined,
    invalid: false,
  },
);
const emit = defineEmits<{ change: [state: RichTextState]; caret: [] }>();
const { t, n } = useI18n();

const id = useId();
const state = ref<RichTextState>({ markdown: '', length: 0, over: false, blank: true });
/** Remote images left out of the last paste. */
const droppedRemote = ref(0);

const attributes = (): Record<string, string> => ({
  role: 'textbox',
  'aria-multiline': 'true',
  'aria-labelledby': props.labelledby,
  'aria-describedby': props.describedby === undefined ? `${id}-counter` : `${props.describedby} ${id}-counter`,
  'aria-autocomplete': 'list',
  ...(props.controls === undefined ? {} : { 'aria-controls': props.controls }),
  ...(props.activeDescendant === undefined ? {} : { 'aria-activedescendant': props.activeDescendant }),
  ...(props.disabled ? { 'aria-disabled': 'true' } : {}),
  ...(props.invalid ? { 'aria-invalid': 'true' } : {}),
  class: 'rich__field',
  'data-part': 'rich-text-field',
});

function stripUnknownAttachments(fragment: Fragment): Fragment {
  const nodes: ProseMirrorNode[] = [];
  fragment.forEach((node) => {
    const isAttachment = node.type.name === EDITOR_NODES.image || node.type.name === EDITOR_NODES.file;
    if (isAttachment && props.knownAttachment?.(String(node.attrs.attachmentId)) !== true) return;
    nodes.push(node.isLeaf ? node : node.copy(stripUnknownAttachments(node.content)));
  });
  return Fragment.from(nodes);
}

// `.png` has no base, and a name may be blank: an image's text is never empty (ADR-0087 §8).
const baseName = (name: string): string => name.replace(/\.[^.]+$/, '').trim() || name.trim() || t('tickets.editor.image');

/** Uploads the files and puts each where it fell (`at`), or at the caret: a raster image the API shows inline as an image, any other file as a chip. */
async function insertFiles(files: readonly File[], at?: number, kind: 'auto' | 'file' = 'auto'): Promise<void> {
  if (props.upload === undefined) return;
  let position = at;
  for (const file of files) {
    const uploaded = await props.upload(file);
    const current = editor.value;
    if (uploaded === undefined || current === undefined || current.isDestroyed) continue;
    const image = kind === 'auto' && INLINE_IMAGE_TYPES.has(uploaded.contentType || file.type);
    const node: JSONContent = image ? { type: EDITOR_NODES.image, attrs: { attachmentId: uploaded.id, alt: baseName(uploaded.name) } } : { type: EDITOR_NODES.file, attrs: { attachmentId: uploaded.id, name: uploaded.name } };
    const where = position === undefined ? current.state.selection.from : Math.min(position, current.state.doc.content.size);
    current.chain().insertContentAt(where, node).run();
    if (position !== undefined) position = where + 1;
  }
}

function onPaste(_view: EditorView, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (data === null || props.disabled) return false;
  const files = Array.from(data.files ?? []);
  if (files.length > 0 && props.upload !== undefined) {
    // A copied picture carries the file itself, and often an HTML copy of it with a remote address: the file is what goes.
    event.preventDefault();
    droppedRemote.value = 0;
    void insertFiles(files);
    return true;
  }
  const html = data.getData('text/html');
  droppedRemote.value = 0;
  if (html !== '') {
    const sources = pastedImageSources(html);
    droppedRemote.value = sources.remote;
    const carried = sources.data.flatMap((source, index) => fileOfDataUrl(source, `${t('tickets.editor.image')} ${String(index + 1)}`) ?? []);
    if (carried.length > 0) void insertFiles(carried);
  }
  return false;
}

function onDrop(view: EditorView, event: DragEvent, _slice: Slice, moved: boolean): boolean {
  if (moved || props.disabled) return false;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length === 0) {
    // Dropped HTML (an image dragged from a web page) is read like a paste: its remote images are left out, and the editor says so.
    droppedRemote.value = pastedImageSources(event.dataTransfer?.getData('text/html') ?? '').remote;
    return false;
  }
  if (props.upload === undefined) return false;
  event.preventDefault();
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
  void insertFiles(files, at);
  return true;
}

const editorProps = () => ({
  attributes: attributes(),
  handleKeyDown: (_view: EditorView, event: KeyboardEvent): boolean => props.keydown?.(event) === true,
  handlePaste: onPaste,
  handleDrop: onDrop,
  transformPastedHTML: pastedHtmlForSubset,
  transformPasted: (slice: Slice): Slice => new Slice(stripUnknownAttachments(slice.content), slice.openStart, slice.openEnd),
});

function refresh(): void {
  const current = editor.value;
  if (current === undefined) return;
  const { markdown, document } = editorMarkdown(current.getJSON());
  state.value = { markdown, length: markdown.length, over: markdown.length > props.max, blank: document.blocks.length === 0 };
  emit('change', state.value);
}

const editor = useEditor({
  extensions: richTextExtensions({ headingLevels: props.headingLevels, imageSource: (attachmentId) => props.imageSource(attachmentId), imageLabel: (alt) => t('tickets.markdown.image', { alt }) }),
  editable: !props.disabled,
  ...(props.content === undefined ? {} : { content: props.content }),
  editorProps: editorProps(),
  onCreate: refresh,
  onUpdate: () => {
    refresh();
    emit('caret');
  },
  onSelectionUpdate: () => emit('caret'),
});

watch(
  () => [props.disabled, props.invalid, props.labelledby, props.describedby, props.controls, props.activeDescendant],
  () => {
    const current = editor.value;
    if (current === undefined || current.isDestroyed) return;
    current.setEditable(!props.disabled, false);
    current.setOptions({ editorProps: editorProps() });
  },
);
onBeforeUnmount(() => editor.value?.destroy());

// The toolbar. Each button keeps the selection (mousedown does not take the focus from the text) and says whether its format applies where the caret is.
interface Tool {
  readonly key: string;
  readonly label: string;
  readonly short: string;
  readonly active: boolean;
  readonly run: () => void;
}
const chain = () => editor.value?.chain().focus();
const tools = computed((): Tool[] => {
  const current = editor.value;
  if (current === undefined) return [];
  const active = (name: string, attributes?: Record<string, unknown>): boolean => current.isActive(name, attributes);
  return [
    ...props.headingLevels.map((level) => ({ key: `h${String(level)}`, label: t('tickets.editor.heading', { level }), short: t('tickets.editor.headingShort', { level }), active: active('heading', { level }), run: () => chain()?.toggleHeading({ level }).run() })),
    { key: 'bold', label: t('tickets.editor.bold'), short: t('tickets.editor.boldShort'), active: active('bold'), run: () => chain()?.toggleBold().run() },
    { key: 'italic', label: t('tickets.editor.italic'), short: t('tickets.editor.italicShort'), active: active('italic'), run: () => chain()?.toggleItalic().run() },
    { key: 'underline', label: t('tickets.editor.underline'), short: t('tickets.editor.underlineShort'), active: active('underline'), run: () => chain()?.toggleUnderline().run() },
    { key: 'strike', label: t('tickets.editor.strike'), short: t('tickets.editor.strikeShort'), active: active('strike'), run: () => chain()?.toggleStrike().run() },
    { key: 'bulletList', label: t('tickets.editor.bulletList'), short: t('tickets.editor.bulletListShort'), active: active('bulletList'), run: () => chain()?.toggleBulletList().run() },
    { key: 'orderedList', label: t('tickets.editor.orderedList'), short: t('tickets.editor.orderedListShort'), active: active('orderedList'), run: () => chain()?.toggleOrderedList().run() },
    { key: 'quote', label: t('tickets.editor.quote'), short: t('tickets.editor.quoteShort'), active: active('blockquote'), run: () => chain()?.toggleBlockquote().run() },
    { key: 'code', label: t('tickets.editor.code'), short: t('tickets.editor.codeShort'), active: active('code'), run: () => chain()?.toggleCode().run() },
    { key: 'codeBlock', label: t('tickets.editor.codeBlock'), short: t('tickets.editor.codeBlockShort'), active: active('codeBlock'), run: () => chain()?.toggleCodeBlock().run() },
  ];
});

// The link: its address (https or mailto only) and its visible words, both required (ADR-0087 §2).
const linking = ref<{ from: number; to: number; url: string; text: string; error?: string }>();
function openLink(): void {
  const current = editor.value;
  if (current === undefined) return;
  closePanels();
  const linked = current.isActive('link');
  if (linked) current.chain().extendMarkRange('link').run();
  const { from, to } = current.state.selection;
  linking.value = { from, to, url: linked ? String(current.getAttributes('link').href ?? '') : '', text: current.state.doc.textBetween(from, to, ' ') };
}
function applyLink(): void {
  const current = editor.value;
  const form = linking.value;
  if (current === undefined || form === undefined) return;
  const url = form.url.trim();
  if (!isAllowedLink(url)) return void (form.error = t('tickets.editor.linkInvalid'));
  if (form.text.trim() === '') return void (form.error = t('tickets.editor.linkTextRequired'));
  current.chain().focus().insertContentAt({ from: form.from, to: form.to }, { type: 'text', text: form.text, marks: [{ type: 'link', attrs: { href: url } }] }).run();
  linking.value = undefined;
}
function removeLink(): void {
  const form = linking.value;
  if (form === undefined) return;
  editor.value?.chain().focus().setTextSelection({ from: form.from, to: form.to }).unsetLink().run();
  linking.value = undefined;
}

// The alternative text of the selected image: the file's name until the agent writes what it shows; never empty (ADR-0087 §8, `alt` on images).
const selectedImage = computed((): { at: number; alt: string } | undefined => {
  const selection = editor.value?.state.selection;
  return selection instanceof NodeSelection && selection.node.type.name === EDITOR_NODES.image ? { at: selection.from, alt: String(selection.node.attrs.alt ?? '') } : undefined;
});
const describing = ref<{ at: number; alt: string; error?: string }>();
function openImageAlt(): void {
  const image = selectedImage.value;
  if (image === undefined) return;
  closePanels();
  describing.value = { ...image };
}
function applyImageAlt(): void {
  const current = editor.value;
  const form = describing.value;
  if (current === undefined || form === undefined) return;
  const alt = form.alt.trim();
  if (alt === '') return void (form.error = t('tickets.editor.imageAltRequired'));
  current.chain().focus().command(({ tr }) => {
    const node = tr.doc.nodeAt(form.at);
    if (node?.type.name !== EDITOR_NODES.image) return false;
    tr.setNodeMarkup(form.at, undefined, { ...node.attrs, alt });
    return true;
  }).run();
  describing.value = undefined;
}

// Emojis: a small picker by short name; the character goes in, never the name.
const picking = ref(false);
const emojiQuery = ref('');
const emojis = computed(() => emojisMatching(emojiQuery.value));
function toggleEmojis(): void {
  const open = !picking.value;
  closePanels();
  picking.value = open;
  emojiQuery.value = '';
}
function insertEmoji(char: string): void {
  editor.value?.chain().focus().insertContent(char).run();
  picking.value = false;
}
function closePanels(): void {
  linking.value = undefined;
  describing.value = undefined;
  picking.value = false;
}

const imageInput = ref<HTMLInputElement>();
const fileInput = ref<HTMLInputElement>();
function onChoose(event: Event, kind: 'auto' | 'file'): void {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = '';
  editor.value?.commands.focus();
  void insertFiles(files, undefined, kind);
}

/** The text block the caret is in, up to the caret, one character per position (an image or a file is one), and where the block starts. */
function textBeforeCaret(): { text: string; caret: number; start: number } | undefined {
  const current = editor.value;
  if (current === undefined) return undefined;
  const { selection } = current.state;
  if (!selection.empty) return undefined;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return undefined;
  const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, (node) => (node.type.name === 'hardBreak' ? '\n' : '￼'));
  return { text, caret: $from.parentOffset, start: $from.start() };
}

defineExpose({
  editor,
  focus: (): void => void editor.value?.commands.focus(),
  /** Empties the text; `false`: no change event. */
  clear: (): void => {
    editor.value?.commands.clearContent(true);
    droppedRemote.value = 0;
    closePanels();
  },
  /** Replaces the text (an undone reply). */
  setContent: (content: JSONContent): void => {
    editor.value?.chain().setContent(content, { emitUpdate: true }).focus('end').run();
  },
  /** Puts content at the caret, or in place of `range` (a typed `/shortcut`). A single paragraph flows into the line the caret is in. */
  insert: (content: JSONContent, range?: { from: number; to: number }): void => {
    const current = editor.value;
    if (current === undefined) return;
    const blocks = content.content ?? [];
    const only = blocks.length === 1 && blocks[0]?.type === 'paragraph' ? (blocks[0].content ?? []) : blocks;
    const where = range ?? { from: current.state.selection.from, to: current.state.selection.to };
    if (only.length === 0) current.chain().focus().deleteRange(where).run(); // an empty quick reply only takes the place of its `/shortcut`
    else current.chain().focus().insertContentAt(where, only).run();
  },
  textBeforeCaret,
  /** Takes the images and files of an attachment out of the text: the agent removed the file from the draft. */
  removeAttachment: (attachmentId: string): void => {
    const current = editor.value;
    if (current === undefined) return;
    const ranges: { from: number; to: number }[] = [];
    current.state.doc.descendants((node, position) => {
      if ((node.type.name === EDITOR_NODES.image || node.type.name === EDITOR_NODES.file) && node.attrs.attachmentId === attachmentId) ranges.push({ from: position, to: position + node.nodeSize });
    });
    if (ranges.length === 0) return;
    const tr = current.state.tr;
    for (const range of ranges.reverse()) tr.delete(range.from, range.to);
    current.view.dispatch(tr);
  },
  state,
});
</script>

<template>
  <div
    class="rich"
    :class="{ 'rich--disabled': disabled }"
    data-part="rich-text"
  >
    <div
      class="rich__toolbar"
      role="toolbar"
      :aria-label="t('tickets.editor.toolbar')"
      :aria-disabled="disabled ? 'true' : undefined"
    >
      <button
        v-for="tool in tools"
        :key="tool.key"
        type="button"
        class="rich__tool"
        :class="`rich__tool--${tool.key}`"
        :data-tool="tool.key"
        :aria-label="tool.label"
        :title="tool.label"
        :aria-pressed="tool.active ? 'true' : 'false'"
        :disabled="disabled"
        @mousedown.prevent
        @click="tool.run()"
      >
        {{ tool.short }}
      </button>
      <button
        type="button"
        class="rich__tool"
        data-tool="link"
        :aria-label="t('tickets.editor.link')"
        :title="t('tickets.editor.link')"
        :aria-expanded="linking ? 'true' : 'false'"
        :disabled="disabled"
        @mousedown.prevent
        @click="openLink"
      >
        {{ t('tickets.editor.link') }}
      </button>
      <button
        type="button"
        class="rich__tool"
        data-tool="emoji"
        :aria-label="t('tickets.editor.emoji')"
        :title="t('tickets.editor.emoji')"
        :aria-expanded="picking ? 'true' : 'false'"
        :disabled="disabled"
        @mousedown.prevent
        @click="toggleEmojis"
      >
        🙂
      </button>
      <template v-if="upload">
        <button
          type="button"
          class="rich__tool"
          data-tool="image"
          :disabled="disabled"
          @mousedown.prevent
          @click="imageInput?.click()"
        >
          {{ t('tickets.editor.image') }}
        </button>
        <button
          type="button"
          class="rich__tool"
          data-tool="file"
          :disabled="disabled"
          @mousedown.prevent
          @click="fileInput?.click()"
        >
          {{ t('tickets.editor.file') }}
        </button>
        <button
          type="button"
          class="rich__tool"
          data-tool="imageAlt"
          :title="t('tickets.editor.imageAlt')"
          :aria-expanded="describing ? 'true' : 'false'"
          :disabled="disabled || selectedImage === undefined"
          @mousedown.prevent
          @click="openImageAlt"
        >
          {{ t('tickets.editor.imageAlt') }}
        </button>
        <input
          ref="imageInput"
          class="rich__input"
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          tabindex="-1"
          :aria-label="t('tickets.editor.image')"
          data-part="rich-image-input"
          @change="onChoose($event, 'auto')"
        >
        <input
          ref="fileInput"
          class="rich__input"
          type="file"
          multiple
          tabindex="-1"
          :aria-label="t('tickets.editor.file')"
          data-part="rich-file-input"
          @change="onChoose($event, 'file')"
        >
      </template>
    </div>
    <form
      v-if="linking"
      class="rich__panel"
      data-part="link-form"
      @submit.prevent="applyLink"
    >
      <label class="rich__panel-field">
        <span>{{ t('tickets.editor.linkUrl') }}</span>
        <input
          v-model="linking.url"
          type="url"
          inputmode="url"
          data-part="link-url"
          @keydown.esc.prevent="closePanels(); editor?.commands.focus()"
        >
      </label>
      <label class="rich__panel-field">
        <span>{{ t('tickets.editor.linkText') }}</span>
        <input
          v-model="linking.text"
          type="text"
          data-part="link-text"
          @keydown.esc.prevent="closePanels(); editor?.commands.focus()"
        >
      </label>
      <p
        v-if="linking.error"
        class="rich__error"
        role="alert"
        data-part="link-error"
      >
        {{ linking.error }}
      </p>
      <div class="rich__panel-actions">
        <button
          type="submit"
          class="rich__tool"
          data-part="link-apply"
        >
          {{ t('tickets.editor.linkApply') }}
        </button>
        <button
          v-if="linking.url !== ''"
          type="button"
          class="rich__tool"
          data-part="link-remove"
          @click="removeLink"
        >
          {{ t('tickets.editor.linkRemove') }}
        </button>
        <button
          type="button"
          class="rich__tool"
          @click="closePanels(); editor?.commands.focus()"
        >
          {{ t('tickets.editor.linkCancel') }}
        </button>
      </div>
    </form>
    <form
      v-if="describing"
      class="rich__panel"
      data-part="image-alt-form"
      @submit.prevent="applyImageAlt"
    >
      <label class="rich__panel-field">
        <span>{{ t('tickets.editor.imageAltText') }}</span>
        <input
          v-model="describing.alt"
          type="text"
          data-part="image-alt-text"
          @keydown.esc.prevent="closePanels(); editor?.commands.focus()"
        >
      </label>
      <p
        v-if="describing.error"
        class="rich__error"
        role="alert"
        data-part="image-alt-error"
      >
        {{ describing.error }}
      </p>
      <div class="rich__panel-actions">
        <button
          type="submit"
          class="rich__tool"
          data-part="image-alt-apply"
        >
          {{ t('tickets.editor.imageAltApply') }}
        </button>
        <button
          type="button"
          class="rich__tool"
          @click="closePanels(); editor?.commands.focus()"
        >
          {{ t('tickets.editor.linkCancel') }}
        </button>
      </div>
    </form>
    <div
      v-if="picking"
      class="rich__panel"
      data-part="emoji-picker"
    >
      <input
        v-model="emojiQuery"
        type="search"
        class="rich__emoji-search"
        :aria-label="t('tickets.editor.emojiSearch')"
        :placeholder="t('tickets.editor.emojiSearch')"
        data-part="emoji-search"
        @keydown.esc.prevent="closePanels(); editor?.commands.focus()"
      >
      <p
        v-if="emojis.length === 0"
        class="rich__hint"
      >
        {{ t('tickets.editor.emojiNone') }}
      </p>
      <div
        v-else
        class="rich__emojis"
      >
        <button
          v-for="emoji in emojis"
          :key="emoji.name"
          type="button"
          class="rich__emoji"
          :aria-label="t('tickets.editor.emojiInsert', { name: emoji.name })"
          :title="`:${emoji.name}:`"
          data-part="emoji"
          @click="insertEmoji(emoji.char)"
        >
          {{ emoji.char }}
        </button>
      </div>
    </div>
    <EditorContent
      :editor="editor"
      class="rich__content"
    />
    <p
      v-if="droppedRemote > 0"
      class="rich__notice"
      role="status"
      data-part="remote-image-dropped"
    >
      {{ t('tickets.editor.remoteImageDropped', droppedRemote) }}
    </p>
    <p
      :id="`${id}-counter`"
      class="rich__counter"
      :class="{ 'rich__counter--over': state.over }"
      data-part="markdown-counter"
      :role="state.over ? 'alert' : undefined"
    >
      {{ state.over ? t('tickets.editor.counterOver', { max: n(max) }) : t('tickets.editor.counter', { length: n(state.length), max: n(max) }) }}
    </p>
  </div>
</template>

<style scoped>
.rich {
  display: grid;
  gap: var(--space-1);
}

.rich__toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.rich__tool {
  min-width: 2rem;
  min-height: 2rem;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.rich__tool[aria-pressed='true'] {
  background: var(--color-surface-sunken);
  border-color: var(--color-line-strong);
  font-weight: 700;
}

.rich__tool:disabled {
  cursor: default;
  opacity: 0.6;
}

.rich__tool--bold { font-weight: 700; }
.rich__tool--italic { font-style: italic; }
.rich__tool--underline { text-decoration: underline; }
.rich__tool--strike { text-decoration: line-through; }

.rich__input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.rich__panel {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.rich__panel-field {
  display: grid;
  gap: var(--space-1);
  font-size: var(--text-sm);
}

.rich__panel-field input,
.rich__emoji-search {
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.rich__panel-actions,
.rich__emojis {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.rich__emoji {
  min-width: 2.25rem;
  min-height: 2.25rem;
  font-size: var(--text-lg);
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.rich__emoji:hover,
.rich__emoji:focus-visible {
  border-color: var(--color-line-strong);
}

/* The text: the field of before, now holding paragraphs, lists and the files of the draft. */
.rich__content :deep(.rich__field) {
  min-height: 6rem;
  max-height: 24rem;
  overflow-y: auto;
  padding: var(--space-2) var(--space-3);
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.rich--disabled .rich__content :deep(.rich__field) {
  background: var(--color-surface-sunken);
  color: var(--color-ink-muted);
}

.rich__content :deep(.rich__field > * + *) {
  margin-block-start: var(--space-2);
}

.rich__content :deep(p),
.rich__content :deep(h1),
.rich__content :deep(h2),
.rich__content :deep(h3) {
  margin: 0;
}

.rich__content :deep(h1),
.rich__content :deep(h2),
.rich__content :deep(h3) {
  font-size: var(--text-md);
  font-weight: 700;
}

.rich__content :deep(ul),
.rich__content :deep(ol) {
  margin: 0;
  padding-inline-start: var(--space-5);
}

.rich__content :deep(blockquote) {
  margin: 0;
  padding-inline-start: var(--space-3);
  border-inline-start: 3px solid var(--color-line-strong);
  color: var(--color-ink-muted);
}

.rich__content :deep(code),
.rich__content :deep(pre) {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

.rich__content :deep(pre) {
  margin: 0;
  padding: var(--space-2) var(--space-3);
}

.rich__content :deep(.rich__image) {
  display: inline-block;
  max-inline-size: min(100%, 20rem);
  max-block-size: 12rem;
  vertical-align: middle;
  border-radius: var(--radius-sm);
}

.rich__content :deep(.rich__file) {
  display: inline-block;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.rich__content :deep(.rich__image-label) {
  color: var(--color-ink-muted);
}

.rich__content :deep(.ProseMirror-selectednode) {
  outline: 2px solid var(--color-line-strong);
}

.rich__hint,
.rich__notice,
.rich__counter {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.rich__counter {
  justify-self: end;
}

.rich__counter--over,
.rich__error {
  margin: 0;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--triage-urgent-ink);
}
</style>
