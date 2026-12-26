<script setup lang="ts">
import { MAX_MARKDOWN_MESSAGE_BODY } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { EDITOR_NODES, INLINE_IMAGE_TYPES, editorMarkdown, emojisMatching, fileOfDataUrl, isAllowedLink, pastedHtmlForSubset, pastedImageSources } from '../../utils/rich-text';
import type { HeadingLevel, RichTextState, UploadedFile } from '../../utils/rich-text';
import type { RichTextDialect, RichTextTool, RichTextToolGroup } from '../../utils/rich-text-dialect';
import { richTextExtensions } from '../../utils/rich-text-extensions';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/icons';
import { TOOL_GAP, TOOL_SIZE, toolsThatFit } from './toolbar';

/**
 * The visual editor of what an agent writes (ADR-0087 §4): one editor for every surface (a reply and an internal note now; the signature and the quick replies
 * reuse it), with the toolbar trimmed per surface (`headingLevels`, and no image or file without `upload`). The agent never types markdown: the editor's
 * document is written to the closed subset (`utils/rich-text.ts`) on every change, and that markdown is what the parent sends, keeps and counts: the counter
 * shows its length against the limit of the API, and `change` says when it is over.
 *
 * Pasted HTML (Gmail, Outlook, Docs) is read through the editor's schema, which keeps only the subset (tables become lines of text); a pasted or dropped image is
 * uploaded as a pending file of the draft (`upload`, the composer's attachment picker) and put where it fell; a remote image in pasted HTML is dropped with a
 * notice and never fetched. Images and files of the draft show through `imageSource`.
 *
 * A surface that writes more than a message (an article of Dojo, ADR-0170 §1) gives its own schema, markdown and tools as a `dialect`; the bar, the panels, the keys and the counter stay
 * these. It attaches no files: it asks for the words of each image as it goes in, and hands over what the surface takes its own way (`takeFile`).
 *
 * As a `sheet` (the editor of an article) there is no frame: the bar is first and floats over what is written, sticking under the page's bar (`--editor-stick`), its tools in groups with no
 * `Aa`, and the text grows with the page. What the surface writes above the text (`heading`) and under it (`foot`) goes on the same sheet.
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
    /** Attaches files to the draft without putting them in the text (the composer's chips); without it the attach tool puts the file in the text. */
    attach?: () => void;
    /** Files dropped on the frame outside the text (the bar, the chips, an empty draft): the parent attaches them like `attach` does. */
    attachDropped?: (files: File[]) => void;
    /** Why the draft cannot take another file (it holds the most a message carries): the attach tool is disabled and says so. */
    attachBlocked?: string;
    /** Whether a file belongs to the draft: a pasted reference to any other is dropped (the API would refuse it, ADR-0087 §2). */
    knownAttachment?: (attachmentId: string) => boolean;
    /** The parent's keys first (send, the quick reply picker): `true` when it took the key. */
    keydown?: (event: KeyboardEvent) => boolean;
    /** The listbox the field drives, and its active option (a quick reply picker opened by a shortcut). */
    controls?: string;
    activeDescendant?: string;
    /** The parent says the text is refused (a field it does not know, a refusal of the API): the field says so to assistive technology. */
    invalid?: boolean;
    /** What the surface writes beyond a message: its schema, markdown and tools (an article of Dojo). Read once, when the field is made. */
    dialect?: RichTextDialect;
    layout?: 'frame' | 'sheet';
    /** What an empty sheet says where to write. */
    placeholder?: string;
    /** What the field starts with (a saved signature or quick reply, ADR-0087 §5-§6), read once when it is made; the focus stays where it is. */
    content?: JSONContent;
  }>(),
  {
    describedby: undefined,
    disabled: false,
    headingLevels: () => [1, 2, 3],
    max: MAX_MARKDOWN_MESSAGE_BODY,
    upload: undefined,
    attach: undefined,
    attachDropped: undefined,
    attachBlocked: undefined,
    knownAttachment: undefined,
    keydown: undefined,
    controls: undefined,
    activeDescendant: undefined,
    content: undefined,
    dialect: undefined,
    layout: 'frame',
    placeholder: undefined,
    invalid: false,
  },
);
const emit = defineEmits<{ change: [state: RichTextState]; caret: [] }>();
const { t, n } = useI18n();

const id = useId();
/** The bar and the layers that hang from it. */
const dock = ref<HTMLElement>();
const state = ref<RichTextState>({ markdown: '', length: 0, over: false, blank: true });
const imagesOnly = props.dialect !== undefined;
const sheet = props.layout === 'sheet';
const empty = ref(false);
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
  ...(props.placeholder === undefined ? {} : { 'aria-placeholder': props.placeholder }),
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

/** A surface of images only: the image is selected and its words asked for, unless the agent went on to something else while it uploaded. */
function askForWords(attachmentId: string): void {
  const current = editor.value;
  if (current === undefined) return;
  let at: number | undefined;
  current.state.doc.descendants((node, position) => {
    if (node.type.name === EDITOR_NODES.image && node.attrs.attachmentId === attachmentId) at = position;
  });
  const focused = document.activeElement;
  if (at === undefined || (focused !== null && focused !== document.body && root.value?.contains(focused) !== true)) return;
  current.commands.setNodeSelection(at);
  closePanels();
  describing.value = { at, alt: String(current.state.doc.nodeAt(at)?.attrs.alt ?? '') };
  opened('imageAlt');
  void nextTick(() => dock.value?.querySelector<HTMLInputElement>('[data-part="image-alt-text"]')?.select());
}

/** Uploads the files and puts each where it fell (`at`), or at the caret: a raster image the API shows inline as an image, any other file as a chip. */
async function insertFiles(files: readonly File[], at?: number, kind: 'auto' | 'file' = 'auto'): Promise<void> {
  if (props.upload === undefined) return;
  let position = at;
  for (const file of files) {
    if (props.dialect?.takeFile(file, position) === true) continue;
    const uploaded = await props.upload(file);
    const current = editor.value;
    if (uploaded === undefined || current === undefined || current.isDestroyed) continue;
    const image = imagesOnly || (kind === 'auto' && INLINE_IMAGE_TYPES.has(uploaded.contentType || file.type));
    const node: JSONContent = image ? { type: EDITOR_NODES.image, attrs: { attachmentId: uploaded.id, alt: baseName(uploaded.name) } } : { type: EDITOR_NODES.file, attrs: { attachmentId: uploaded.id, name: uploaded.name } };
    const where = position === undefined ? current.state.selection.from : Math.min(position, current.state.doc.content.size);
    current.chain().insertContentAt(where, node).run();
    if (position !== undefined) position = where + 1;
    if (imagesOnly && files.length === 1) askForWords(uploaded.id);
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

/** The room the caret is kept in, clear of the bar that sticks over a sheet and of the actions at the foot of a phone: read as ProseMirror scrolls, never before. */
const clearance = {
  get top(): number {
    const bar = dock.value;
    return bar === undefined ? 0 : (parseFloat(getComputedStyle(bar).top) || 0) + bar.offsetHeight + 8;
  },
  get bottom(): number {
    return (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--editor-frame-foot')) || 0) + 16;
  },
  left: 0,
  right: 0,
};

const editorProps = () => ({
  attributes: attributes(),
  handleKeyDown: (_view: EditorView, event: KeyboardEvent): boolean => props.keydown?.(event) === true,
  handlePaste: onPaste,
  handleDrop: onDrop,
  transformPastedHTML: props.dialect?.pastedHtml ?? pastedHtmlForSubset,
  transformPasted: (slice: Slice): Slice => new Slice(stripUnknownAttachments(slice.content), slice.openStart, slice.openEnd),
  ...(sheet ? { scrollMargin: clearance, scrollThreshold: clearance } : {}),
});

function refresh(): void {
  const current = editor.value;
  if (current === undefined) return;
  const { markdown, document } = (props.dialect?.write ?? editorMarkdown)(current.getJSON(), window.location.origin);
  empty.value = current.isEmpty;
  state.value = { markdown, length: markdown.length, over: markdown.length > props.max, blank: document.blocks.length === 0 };
  emit('change', state.value);
}

const editor = useEditor({
  extensions: (props.dialect?.extensions ?? richTextExtensions)({ headingLevels: props.headingLevels, imageSource: (attachmentId) => props.imageSource(attachmentId), imageLabel: (alt) => t('tickets.markdown.image', { alt }) }),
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

/**
 * The bar under the text, in the same frame: `Aa` switches it between the insert tools and the formatting ones, at the same height. Every tool is a fixed square with a picture and
 * a name, so pressing one never widens it, and what does not fit the width goes into ⋯ instead of a second row (the text never moves). Each button keeps the selection (mousedown
 * does not take the focus from the text), a format says whether it applies where the caret is, and a command never scrolls the page to the text. The bar is drawn on the first
 * paint, the same bar it keeps once the editor exists. The parent puts its send button at the end of the bar (`send`) and its files between the text and the bar
 * (`attachments`); a surface without either keeps the same bar.
 */
type Tool = RichTextTool;
const quiet = { scrollIntoView: false } as const;
const chain = () => editor.value?.chain().focus(undefined, quiet);
/** The tools work from the first paint: a command waits for nothing but the editor, and does nothing without it. */
const ready = computed(() => !props.disabled);
const formatting = ref(false);

const formatTools = computed((): RichTextToolGroup => {
  const current = editor.value;
  const format = (key: string, icon: IconName, name: string, run: () => void, attributes?: Record<string, unknown>, ofBlock = false): Tool => ({
    key,
    label: t(`tickets.editor.${key}`),
    icon,
    pressed: current?.isActive(name, attributes) === true,
    disabled: !ready.value || (ofBlock && inLine.value),
    run,
  });
  const block = (key: string, icon: IconName, name: string, run: () => void, attributes?: Record<string, unknown>): Tool => format(key, icon, name, run, attributes, true);
  return {
    primary: [
      format('bold', 'bold', 'bold', () => chain()?.toggleBold().run()),
      format('italic', 'italic', 'italic', () => chain()?.toggleItalic().run()),
      block('bulletList', 'bullet-list', 'bulletList', () => chain()?.toggleBulletList().run()),
      block('orderedList', 'ordered-list', 'orderedList', () => chain()?.toggleOrderedList().run()),
    ],
    extra: [
      ...props.headingLevels.map((level) => ({ ...block(`h${String(level)}`, 'heading', 'heading', () => chain()?.toggleHeading({ level }).run(), { level }), label: t('tickets.editor.heading', { level }) })),
      format('underline', 'underline', 'underline', () => chain()?.toggleUnderline().run()),
      format('strike', 'strike', 'strike', () => chain()?.toggleStrike().run()),
      block('quote', 'quote', 'blockquote', () => chain()?.toggleBlockquote().run()),
      format('code', 'code', 'code', () => chain()?.toggleCode().run()),
      block('codeBlock', 'code-block', 'codeBlock', () => chain()?.toggleCodeBlock().run()),
    ],
  };
});

const imageTypes = props.dialect?.imageTypes.join(',') ?? 'image/png,image/jpeg,image/gif,image/webp';
const imageInput = ref<HTMLInputElement>();
const fileInput = ref<HTMLInputElement>();
/** The caret is where only words go (a cell of a table): the formats of a whole block do not apply. */
const inLine = computed(() => {
  const parent = editor.value?.state.selection.$from.parent;
  return parent?.isTextblock === true && !(parent.type.spec.group ?? '').split(' ').includes('block');
});
/** A tool of the surface as the bar runs it: a menu of its own opens over the text. */
const wired = (tool: Tool): Tool => ({ ...tool, disabled: tool.disabled || !ready.value, ...(tool.menu === undefined ? {} : { expanded: menuKey.value === tool.key, run: () => void toggleMenu(tool.key) }) });
const ownTools = computed((): RichTextToolGroup => {
  const own = props.dialect?.tools(editor.value) ?? { primary: [], extra: [] };
  return { primary: own.primary.map(wired), extra: own.extra.map(wired) };
});
const fileTool = computed((): Tool => ({
  key: 'file',
  label: props.attach === undefined ? t('tickets.editor.file') : t('tickets.attachments.add'),
  icon: 'paperclip',
  disabled: !ready.value || (props.attach !== undefined && props.attachBlocked !== undefined),
  ...(props.attach !== undefined && props.attachBlocked !== undefined ? { note: props.attachBlocked } : {}),
  run: () => (props.attach ?? (() => fileInput.value?.click()))(),
}));
const insertTools = computed((): RichTextToolGroup => ({
  primary: [
    { key: 'link', label: t('tickets.editor.link'), icon: 'link', expanded: linking.value !== undefined, disabled: !ready.value, run: openLink },
    { key: 'emoji', label: t('tickets.editor.emoji'), icon: 'smile', expanded: picking.value, disabled: !ready.value, run: toggleEmojis },
    ...(props.upload === undefined
      ? []
      : [
          { key: 'image', label: t('tickets.editor.image'), icon: 'image', disabled: !ready.value, run: () => imageInput.value?.click() },
          ...(imagesOnly ? [] : [fileTool.value]),
          { key: 'imageAlt', label: t('tickets.editor.imageAlt'), icon: 'image-text', expanded: describing.value !== undefined, disabled: !ready.value || selectedImage.value === undefined, run: openImageAlt },
        ] satisfies Tool[]),
    ...ownTools.value.primary,
  ],
  extra: ownTools.value.extra,
}));

/** The bar of a sheet: how the text reads, what it is made of and what is put in it, a divider between each; the rest in ⋯. `starts`: the tools that open a group. */
const sheetTools = computed((): RichTextToolGroup & { readonly starts: ReadonlySet<string> } => {
  const current = editor.value;
  const format = formatTools.value;
  const insert = insertTools.value.primary;
  const named = (list: readonly Tool[], ...keys: string[]): Tool[] => keys.flatMap((key) => list.find((tool) => tool.key === key) ?? []);
  const paragraph: Tool = { key: 'paragraph', label: t('tickets.editor.paragraph'), icon: 'note', pressed: current?.isActive('paragraph') === true, disabled: !ready.value || inLine.value, run: () => chain()?.setParagraph().run() };
  const style: Tool = { key: 'style', label: t('tickets.editor.style'), icon: 'heading', expanded: menuKey.value === 'style', disabled: !ready.value, run: () => void toggleMenu('style'), menu: [paragraph, ...format.extra.filter((tool) => tool.icon === 'heading')] };
  const own = (props.dialect?.sheetTools(current) ?? []).map(wired);
  const groups = [
    [style, ...named(format.primary, 'bold', 'italic')],
    [...named(insert, 'link'), ...named(format.primary, 'bulletList', 'orderedList')],
    [...named(insert, 'image'), ...own],
  ];
  return {
    primary: groups.flat(),
    extra: [...named(format.extra, 'underline', 'strike', 'quote', 'code', 'codeBlock'), ...named(insert, 'emoji', 'imageAlt')],
    starts: new Set(groups.slice(1).flatMap((group) => group[0]?.key ?? [])),
  };
});

/** A square of the bar of a sheet, a divider of it with its margins, and the inset at each end. */
const SHEET_TOOL = 40;
const SHEET_DIVIDER = 9;
const SHEET_INSET = 8;

/** The width the tools have (the bar less `Aa` and what the parent puts at its end), measured as it changes; unknown until then, which keeps every tool. */
const toolsRow = ref<HTMLElement>();
const toolsWidth = ref<number>();
let resizing: ResizeObserver | undefined;
onMounted(() => {
  const measured = sheet ? dock.value : toolsRow.value; // the bar of a sheet is as wide as its tools: the room is its row's
  if (measured === undefined || typeof ResizeObserver === 'undefined') return;
  resizing = new ResizeObserver(([entry]) => {
    const width = entry?.contentRect.width;
    toolsWidth.value = width === undefined || width === 0 ? undefined : width;
  });
  resizing.observe(measured);
});
onBeforeUnmount(() => resizing?.disconnect());

const shown = computed((): { bar: readonly Tool[]; more: readonly Tool[] } => {
  const { primary, extra } = sheet ? sheetTools.value : formatting.value ? formatTools.value : insertTools.value;
  const room = sheet && toolsWidth.value !== undefined ? toolsWidth.value - 2 * SHEET_INSET - sheetTools.value.starts.size * SHEET_DIVIDER : toolsWidth.value;
  const fitting = toolsThatFit(room, primary.length, extra.length > 0, sheet ? SHEET_TOOL : TOOL_SIZE, sheet ? 0 : TOOL_GAP);
  return { bar: primary.slice(0, fitting), more: [...primary.slice(fitting), ...extra] };
});

function toggleFormatting(): void {
  closePanels();
  formatting.value = !formatting.value;
}

// ⋯ (the tools that did not fit) and the menu of a tool that has one, over the text. Escape closes it and gives the focus back to what opened it.
const MORE = 'more';
const menuKey = ref<string>();
const menuTools = computed((): readonly Tool[] => {
  if (menuKey.value === MORE) return shown.value.more;
  return [...shown.value.bar, ...shown.value.more].find((tool) => tool.key === menuKey.value)?.menu ?? [];
});
const menuName = computed(() => (menuKey.value === MORE ? t('tickets.editor.more') : [...shown.value.bar, ...shown.value.more].find((tool) => tool.key === menuKey.value)?.label));
const moreButton = ref<HTMLButtonElement>();
const menu = ref<HTMLElement>();
const menuItems = (): HTMLButtonElement[] => [...(menu.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
const triggerOf = (tool: string | undefined): HTMLElement | null => (tool === undefined ? null : (root.value?.querySelector<HTMLElement>(`[role="toolbar"] [data-tool="${tool}"]`) ?? null));
async function toggleMenu(key: string): Promise<void> {
  const open = menuKey.value !== key;
  closePanels();
  if (!open) return;
  menuKey.value = key;
  await nextTick();
  placeMenu(key);
  menuItems()[0]?.focus();
}
/** The menu of a tool opens over its button, as far to the end as the frame lets it; ⋯ keeps the end of the bar. */
const menuStart = ref<string>();
function placeMenu(key: string): void {
  const [box, trigger, frame] = [menu.value, triggerOf(key), menu.value?.offsetParent];
  menuStart.value = undefined;
  if ((key === MORE && !sheet) || box === undefined || trigger === null || frame === null || frame === undefined) return;
  const start = trigger.getBoundingClientRect().left - frame.getBoundingClientRect().left;
  menuStart.value = `max(0px, min(${String(start)}px, 100% - ${String(box.offsetWidth + 4)}px))`;
}
function closeMenu(): void {
  const key = menuKey.value;
  menuKey.value = undefined;
  (triggerOf(key) ?? moreButton.value)?.focus();
}
function chooseInMenu(tool: Tool): void {
  menuKey.value = undefined;
  editor.value?.view.focus(); // at once: what is typed right after goes in the text, not to a menu that is gone
  tool.run();
}
function onMenuKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  const items = menuItems();
  if (items.length === 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}

// The link: its address (https or mailto only) and its visible words, both required (ADR-0087 §2).
const linkOf = (text: string, href: string): JSONContent => ({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] });
const linking = ref<{ from: number; to: number; url: string; text: string; error?: string }>();
function openLink(): void {
  const current = editor.value;
  if (current === undefined) return;
  closePanels();
  const linked = current.isActive('link');
  if (linked) current.chain().extendMarkRange('link').run();
  const { from, to } = current.state.selection;
  linking.value = { from, to, url: linked ? String(current.getAttributes('link').href ?? '') : '', text: current.state.doc.textBetween(from, to, ' ') };
  opened('link');
}
function applyLink(): void {
  const current = editor.value;
  const form = linking.value;
  if (current === undefined || form === undefined) return;
  const url = form.url.trim();
  if (!isAllowedLink(url)) return void (form.error = t('tickets.editor.linkInvalid'));
  if (form.text.trim() === '') return void (form.error = t('tickets.editor.linkTextRequired'));
  current.chain().focus(undefined, quiet).insertContentAt({ from: form.from, to: form.to }, linkOf(form.text, url)).run();
  linking.value = undefined;
}
function removeLink(): void {
  const form = linking.value;
  if (form === undefined) return;
  editor.value?.chain().focus(undefined, quiet).setTextSelection({ from: form.from, to: form.to }).unsetLink().run();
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
  opened('imageAlt');
}
function applyImageAlt(): void {
  const current = editor.value;
  const form = describing.value;
  if (current === undefined || form === undefined) return;
  const alt = form.alt.trim();
  if (alt === '') return void (form.error = t('tickets.editor.imageAltRequired'));
  current.chain().focus(undefined, quiet).command(({ tr }) => {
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
  if (open) opened('emoji');
}
function insertEmoji(char: string): void {
  editor.value?.chain().focus(undefined, quiet).insertContent(char).run();
  picking.value = false;
}
/**
 * The panels (link, alternative text, emoji) and ⋯ are layers over the text that hang from the bar: opening one never moves the text. A panel takes the focus into its first field;
 * Escape or Cancel closes it and gives the focus back to the tool that opened it, or to ⋯ when that tool lives in it. A press outside the editor closes them, the focus left where it went.
 */
const root = ref<HTMLElement>();
let opener: string | undefined;
function opened(tool: string): void {
  opener = tool;
  void nextTick(() => dock.value?.querySelector<HTMLElement>('.rich__pop input, .rich__pop button')?.focus());
}
function dismiss(): void {
  const tool = opener;
  closePanels();
  void nextTick(() => (triggerOf(tool) ?? moreButton.value)?.focus());
}
function onPopKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation(); // a dialog the editor sits in stays open
  dismiss();
}
const onOutside = (event: Event): void => {
  if (event.target instanceof Node && root.value?.contains(event.target)) return;
  if (linking.value !== undefined || describing.value !== undefined || picking.value || menuKey.value !== undefined) closePanels();
};
onMounted(() => document.addEventListener('pointerdown', onOutside));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutside));

/**
 * Files dragged over the frame: with `attachDropped` the whole frame takes them, so an empty draft (no chips yet) still has somewhere to drop them. A drop on the text is the
 * editor's own (it puts the file where it fell) and is left to it; anything else goes to the parent.
 */
const dropping = ref(false);
const frame = ref<HTMLElement>();
const carriesFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files');
function onFrameDragOver(event: DragEvent): void {
  if (props.attachDropped === undefined || props.disabled || !carriesFiles(event)) return;
  event.preventDefault();
  dropping.value = true;
}
function onFrameDragLeave(event: DragEvent): void {
  if (!(event.relatedTarget instanceof Node && frame.value?.contains(event.relatedTarget))) dropping.value = false;
}
function onFrameDrop(event: DragEvent): void {
  dropping.value = false;
  if (props.attachDropped === undefined || props.disabled || event.defaultPrevented) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  event.preventDefault();
  props.attachDropped(files);
}

/** A press on the empty part of the sheet puts the caret in the text. */
function focusEnd(event: MouseEvent): void {
  if (props.disabled) return;
  event.preventDefault();
  editor.value?.commands.focus('end', quiet);
}

function closePanels(): void {
  linking.value = undefined;
  describing.value = undefined;
  picking.value = false;
  menuKey.value = undefined;
  opener = undefined;
}

function onChoose(event: Event, kind: 'auto' | 'file'): void {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = '';
  editor.value?.commands.focus(undefined, quiet);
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
  /** Puts a link at the caret, or in place of the selection; what is typed right after it is no part of it. A code block takes no links: the link goes after it, in a line of its own. */
  insertLink: (text: string, href: string): void => {
    const current = editor.value;
    if (current === undefined) return;
    const { $from, from, to } = current.state.selection;
    const [link, chain] = [linkOf(text, href), current.chain().focus()];
    const inserted = $from.parent.type.spec.code === true ? chain.insertContentAt($from.after(), { type: 'paragraph', content: [link] }) : chain.insertContentAt({ from, to }, link);
    inserted.unsetMark('link').run();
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
    ref="root"
    class="rich"
    :class="{ 'rich--disabled': disabled, 'rich--sheet': sheet }"
    data-part="rich-text"
  >
    <div
      ref="frame"
      class="rich__frame"
      :class="{ 'rich__frame--dropping': dropping }"
      data-part="rich-frame"
      @dragover="onFrameDragOver"
      @dragleave="onFrameDragLeave"
      @drop="onFrameDrop"
    >
      <EditorContent
        v-if="!sheet"
        :editor="editor"
        class="rich__content"
      />
      <div
        v-if="!sheet && $slots.attachments"
        class="rich__attachments"
      >
        <slot name="attachments" />
      </div>
      <div
        ref="dock"
        class="rich__dock"
        data-part="rich-dock"
      >
        <div
          class="rich__bar"
          role="toolbar"
          :aria-label="t('tickets.editor.toolbar')"
          :aria-disabled="disabled ? 'true' : undefined"
        >
          <button
            v-if="!sheet"
            type="button"
            class="rich__tool rich__tool--format"
            data-tool="format"
            :aria-label="t('tickets.editor.formatting')"
            :title="t('tickets.editor.formatting')"
            :aria-pressed="formatting ? 'true' : 'false'"
            :disabled="!ready"
            @mousedown.prevent
            @click="toggleFormatting"
          >
            <span aria-hidden="true">Aa</span>
          </button>
          <span
            v-if="!sheet"
            class="rich__divider"
            aria-hidden="true"
          />
          <div
            ref="toolsRow"
            class="rich__tools"
          >
            <template
              v-for="tool in shown.bar"
              :key="tool.key"
            >
              <span
                v-if="sheet && sheetTools.starts.has(tool.key)"
                class="rich__divider"
                aria-hidden="true"
              />
              <button
                type="button"
                class="rich__tool"
                :data-tool="tool.key"
                :aria-label="tool.label"
                :title="tool.note ?? tool.label"
                :aria-describedby="tool.note === undefined ? undefined : `${id}-note-${tool.key}`"
                :aria-pressed="tool.pressed"
                :aria-haspopup="tool.menu === undefined ? undefined : 'menu'"
                :aria-expanded="tool.expanded"
                :disabled="tool.disabled"
                @mousedown.prevent
                @click="tool.run()"
              >
                <UiIcon :name="tool.icon" :size="sheet ? 20 : 18" />
              </button>
            </template>
            <button
              v-if="shown.more.length > 0"
              ref="moreButton"
              type="button"
              class="rich__tool"
              data-tool="more"
              :aria-label="t('tickets.editor.more')"
              :title="t('tickets.editor.more')"
              aria-haspopup="menu"
              :aria-expanded="menuKey === MORE ? 'true' : 'false'"
              :aria-controls="menuKey === MORE ? `${id}-menu` : undefined"
              :disabled="!ready"
              @mousedown.prevent
              @click="toggleMenu(MORE)"
            >
              <UiIcon name="more" :size="sheet ? 20 : 18" />
            </button>
          </div>
          <div
            v-if="$slots.send"
            class="rich__send"
          >
            <slot name="send" />
          </div>
        </div>
        <form
          v-if="linking"
          class="rich__pop rich__panel"
          data-part="link-form"
          @keydown="onPopKey"
          @submit.prevent="applyLink"
        >
          <label class="rich__panel-field">
            <span>{{ t('tickets.editor.linkUrl') }}</span>
            <input
              v-model="linking.url"
              type="url"
              inputmode="url"
              data-part="link-url"
            >
          </label>
          <label class="rich__panel-field">
            <span>{{ t('tickets.editor.linkText') }}</span>
            <input
              v-model="linking.text"
              type="text"
              data-part="link-text"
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
              @click="dismiss"
            >
              {{ t('tickets.editor.linkCancel') }}
            </button>
          </div>
        </form>
        <form
          v-if="describing"
          class="rich__pop rich__panel"
          data-part="image-alt-form"
          @keydown="onPopKey"
          @submit.prevent="applyImageAlt"
        >
          <label class="rich__panel-field">
            <span>{{ t('tickets.editor.imageAltText') }}</span>
            <input
              v-model="describing.alt"
              type="text"
              data-part="image-alt-text"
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
              @click="dismiss"
            >
              {{ t('tickets.editor.linkCancel') }}
            </button>
          </div>
        </form>
        <div
          v-if="picking"
          class="rich__pop rich__panel"
          data-part="emoji-picker"
          @keydown="onPopKey"
        >
          <input
            v-model="emojiQuery"
            type="search"
            class="rich__emoji-search"
            :aria-label="t('tickets.editor.emojiSearch')"
            :placeholder="t('tickets.editor.emojiSearch')"
            data-part="emoji-search"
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
        <span
          v-for="tool in [...shown.bar, ...shown.more].filter((each) => each.note !== undefined)"
          :id="`${id}-note-${tool.key}`"
          :key="tool.key"
          class="sr-only"
        >{{ tool.note }}</span>
        <div
          v-if="menuKey !== undefined"
          :id="`${id}-menu`"
          ref="menu"
          class="rich__pop rich__menu"
          role="menu"
          :style="menuStart === undefined ? undefined : { insetInline: `${menuStart} auto` }"
          :aria-label="menuName"
          :data-part="menuKey === MORE ? 'more-menu' : 'tool-menu'"
          @keydown="onMenuKey"
        >
          <button
            v-for="tool in menuTools"
            :key="tool.key"
            type="button"
            class="rich__menu-item"
            :role="tool.pressed === undefined ? 'menuitem' : 'menuitemcheckbox'"
            :aria-checked="tool.pressed"
            :data-tool="tool.key"
            :title="tool.note"
            :aria-describedby="tool.note === undefined ? undefined : `${id}-note-${tool.key}`"
            :disabled="tool.disabled"
            tabindex="-1"
            @mousedown.prevent
            @click="chooseInMenu(tool)"
          >
            <UiIcon :name="tool.icon" :size="18" />
            <span>{{ tool.label }}</span>
          </button>
        </div>
        <template v-if="upload">
          <input
            ref="imageInput"
            class="rich__input"
            type="file"
            :accept="imageTypes"
            multiple
            tabindex="-1"
            :aria-label="t('tickets.editor.image')"
            data-part="rich-image-input"
            @change="onChoose($event, 'auto')"
          >
          <input
            v-if="!imagesOnly"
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
      <div
        v-if="sheet"
        class="rich__sheet"
        @mousedown.self="focusEnd"
      >
        <slot name="heading" />
        <div
          class="rich__page"
          @mousedown.self="focusEnd"
        >
          <p
            v-if="placeholder && empty"
            class="rich__placeholder"
            aria-hidden="true"
            data-part="rich-placeholder"
          >
            {{ placeholder }}
          </p>
          <EditorContent
            :editor="editor"
            class="rich__content"
          />
        </div>
        <slot name="foot" />
      </div>
    </div>
    <p
      v-if="droppedRemote > 0"
      class="rich__notice"
      role="status"
      data-part="remote-image-dropped"
    >
      {{ dialect?.remoteImagesDropped(droppedRemote) ?? t('tickets.editor.remoteImageDropped', droppedRemote) }}
    </p>
    <p
      v-show="!sheet || state.length >= max * 0.9"
      :id="`${id}-counter`"
      class="rich__counter"
      :class="{ 'rich__counter--over': state.over }"
      data-part="markdown-counter"
      :role="state.over ? 'alert' : undefined"
    >
      {{ state.over ? (dialect?.overLimit(n(max)) ?? t('tickets.editor.counterOver', { max: n(max) })) : t('tickets.editor.counter', { length: n(state.length), max: n(max) }) }}
    </p>
  </div>
</template>

<style scoped>
.rich {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
}

/* One frame: the text on top, the bar under it. The frame, not the field, wears the edge, so the bar reads as part of what is written. */
.rich__frame {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

/* Files dragged over the frame: it shows it takes them, in the line and the sunken ground of the palette. */
.rich__frame--dropping {
  background: var(--color-surface-sunken);
  border-style: dashed;
}

.rich--disabled .rich__frame {
  background: var(--color-surface-sunken);
}

/* The files the parent lists as chips: inside the frame, between the text and the bar. */
.rich__attachments {
  padding-inline: var(--space-3);
}

/* What lies over the text (the panels, the ⋯ menu) hangs from the top of the bar, so opening it never pushes anything. */
.rich__dock {
  position: relative;
}

/* One row of fixed squares, 44 px high: it never wraps, and what does not fit is in ⋯. */
.rich__bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  min-block-size: var(--tap);
  padding-inline: 6px;
  border-block-start: 1px solid var(--color-line);
}

.rich__tools {
  display: flex;
  flex: 1 1 0;
  flex-wrap: nowrap;
  gap: 4px;
  min-inline-size: 0;
  overflow: hidden;
}

.rich__divider {
  flex: none;
  inline-size: 1px;
  block-size: 1.25rem;
  background: var(--color-line);
}

.rich__send {
  display: flex;
  flex: none;
  align-items: center;
  margin-inline-start: auto;
}

/* The parent's send button sits inside the bar as tall as its tools, with the same room above, below and at its end. */
.rich__send :deep(.btn) {
  min-block-size: 2rem;
  padding-block: 0;
  padding-inline: var(--space-3);
}

/* A tool never changes its size or its weight: pressed is the selected ground, the action ink and a 2 px bar under the picture. */
.rich__tool {
  position: relative;
  display: inline-grid;
  flex: none;
  place-items: center;
  inline-size: 2rem;
  block-size: 2rem;
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.rich__tool:hover:not(:disabled) {
  color: var(--color-ink);
  background: var(--color-surface-sunken);
}

.rich__tool[aria-pressed='true'],
.rich__tool[aria-expanded='true'] {
  color: var(--color-action-text);
  background: var(--color-selected);
}

.rich__tool[aria-pressed='true']::after {
  position: absolute;
  inset-inline: 7px;
  inset-block-end: 2px;
  block-size: 2px;
  content: '';
  background: var(--color-action-text);
  border-radius: 1px;
}

.rich__tool:disabled {
  cursor: default;
  opacity: 0.6;
}

/* A layer over the text, opening upward from the bar, out of the flow. */
.rich__pop {
  --color-surface: var(--color-surface-pop);
  position: absolute;
  inset-block-end: calc(100% + var(--space-1));
  inset-inline-start: var(--space-1);
  z-index: 20;
  max-inline-size: min(calc(100% - 2 * var(--space-1)), 24rem);
  max-block-size: 18rem;
  overflow-y: auto;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.rich__menu {
  display: grid;
  inset-inline: auto var(--space-1);
  min-inline-size: 12rem;
  padding: var(--space-1);
}

.rich__menu-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: 2.25rem;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink);
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.rich__menu-item:hover:not(:disabled),
.rich__menu-item:focus-visible {
  background: var(--color-surface-sunken);
}

.rich__menu-item[aria-checked='true'] {
  color: var(--color-action-text);
  background: var(--color-selected);
}

.rich__menu-item:disabled {
  cursor: default;
  opacity: 0.6;
}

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
  inline-size: min(calc(100% - 2 * var(--space-1)), 24rem);
  padding: var(--space-2);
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

/* The buttons of a panel say words: as wide as they are, not the square of an icon. */
.rich__panel-actions .rich__tool {
  inline-size: auto;
  padding-inline: var(--space-2);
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
  border-radius: var(--radius-md) var(--radius-md) 0 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* The text's focus ring is drawn inside the frame, so it never runs over the bar and its send button under it. */
.rich__content :deep(.rich__field:focus-visible) {
  outline-offset: -3px;
}

.rich--disabled .rich__content :deep(.rich__field) {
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

/* A sheet: no frame, the bar a card of its own over what is written, in sight while the page scrolls under it. */
.rich--sheet {
  gap: var(--space-2);
}

.rich--sheet .rich__frame {
  gap: var(--space-4);
  background: transparent;
  border: 0;
}

.rich--sheet .rich__dock {
  position: sticky;
  inset-block-start: var(--editor-stick, 0px);
  z-index: 3;
  display: grid;
  justify-items: center;
}

.rich--sheet .rich__bar {
  gap: 0;
  max-inline-size: 100%;
  padding: 2px var(--space-2);
  background: var(--color-surface);
  border: 0;
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-raised);
}

.rich--sheet .rich__tools {
  flex: 0 0 auto;
  gap: 0;
  align-items: center;
  overflow: visible;
}

.rich--sheet .rich__divider {
  margin-inline: var(--space-1);
}

.rich--sheet .rich__tool {
  inline-size: 2.5rem;
  block-size: 2.5rem;
  border-radius: var(--radius-md);
}

.rich--sheet .rich__panel-actions .rich__tool {
  inline-size: auto;
}

/* Its layers open downwards. */
.rich--sheet .rich__pop {
  inset-block: calc(100% + var(--space-1)) auto;
}

.rich--sheet .rich__panel {
  inset-inline: 0;
  margin-inline: auto;
}

.rich__page {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  flex: 1;
}

.rich__placeholder {
  position: absolute;
  inset-inline: 0;
  inset-block-start: 0;
  margin: 0;
  color: var(--color-ink-muted);
  pointer-events: none;
}

/* One column that may be narrower than a wide table: the table scrolls in its own box, never the page. */
.rich--sheet .rich__content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.rich--sheet .rich__content :deep(.rich__field) {
  min-height: 12rem;
  max-height: none;
  padding: 0;
  overflow: visible;
  border-radius: 0;
}

.rich--sheet .rich__content :deep(.rich__field:focus-visible) {
  outline-offset: var(--space-2);
}
</style>
