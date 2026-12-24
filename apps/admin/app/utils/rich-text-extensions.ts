import { Extension, InputRule, Node } from '@tiptap/core';
import type { AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import type { StarterKitOptions } from '@tiptap/starter-kit';
import { EDITOR_NODES, emojiFor, isAllowedLink } from './rich-text';
import type { HeadingLevel } from './rich-text';

/**
 * The schema of the panel's visual editor (ADR-0087 §4, A2): TipTap's starter kit trimmed to the subset (no horizontal rule; headings of the surface's levels;
 * links only to https and mailto), plus two inline atoms for the files of the message (an image shown through the panel's preview route, a file as a chip) and
 * the `:name:` emoji rule. What the editor holds is written to markdown by `rich-text.ts`; this schema only decides what can be in the editor at all, so pasted
 * HTML outside it (colours, fonts, remote images, tables) never enters.
 */
export interface RichTextSchemaOptions {
  readonly headingLevels: readonly HeadingLevel[];
  /** The preview address of a file of the draft; `undefined` shows the image's words. */
  readonly imageSource: (attachmentId: string) => string | undefined;
  /** The words of an image with no address (`[imagen: logo]`). */
  readonly imageLabel: (alt: string) => string;
}

const attachmentId = {
  default: '',
  parseHTML: (element: HTMLElement) => element.getAttribute('data-attachment-id') ?? '',
  renderHTML: (attributes: Record<string, unknown>) => ({ 'data-attachment-id': typeof attributes.attachmentId === 'string' ? attributes.attachmentId : '' }),
};

/** An image file of the draft, in the flow of the words: never a remote address, which no rule here reads. */
export const AttachmentImage = Node.create<Pick<RichTextSchemaOptions, 'imageSource' | 'imageLabel'>>({
  name: EDITOR_NODES.image,
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  selectable: true,
  marks: '',
  addOptions: () => ({ imageSource: () => undefined, imageLabel: (alt: string) => alt }),
  addAttributes: () => ({
    attachmentId,
    alt: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('alt') ?? element.getAttribute('data-alt') ?? '', renderHTML: () => ({}) },
  }),
  parseHTML: () => [{ tag: 'img[data-attachment-id]' }, { tag: 'span[data-kind="image"][data-attachment-id]' }],
  renderHTML({ node, HTMLAttributes }) {
    const alt = String(node.attrs.alt ?? '');
    const source = this.options.imageSource(String(node.attrs.attachmentId ?? ''));
    return source === undefined
      ? ['span', { ...HTMLAttributes, 'data-kind': 'image', 'data-alt': alt, class: 'rich__image-label' }, this.options.imageLabel(alt)]
      : ['img', { ...HTMLAttributes, src: source, alt, class: 'rich__image' }];
  },
  renderText: ({ node }) => String(node.attrs.alt ?? ''),
});

/** A file of the draft named in the text: a chip with its name. */
const AttachmentFile = Node.create({
  name: EDITOR_NODES.file,
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  selectable: true,
  marks: '',
  addAttributes: () => ({ attachmentId, name: { default: '', parseHTML: (element: HTMLElement) => element.textContent ?? '', renderHTML: () => ({}) } }),
  parseHTML: () => [{ tag: 'span[data-kind="file"][data-attachment-id]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', { ...HTMLAttributes, 'data-kind': 'file', class: 'rich__file' }, String(node.attrs.name ?? '')],
  renderText: ({ node }) => String(node.attrs.name ?? ''),
});

/** `:name:` becomes its character as the closing colon is typed (ADR-0087 §2: the character is stored, never the short name). Unknown names stay text. */
export const EmojiShortcodes = Extension.create({
  name: 'emojiShortcodes',
  addInputRules: () => [
    new InputRule({
      find: /:([a-z0-9_+-]{1,40}):$/i,
      handler: ({ state, range, match }) => {
        const char = emojiFor(match[1] ?? '');
        if (char === undefined) return null;
        state.tr.insertText(char, range.from, range.to);
      },
    }),
  ],
});

/** Lists nest two levels at most (ADR-0087 §2): Tab in a second-level item does nothing, instead of nesting a third. */
export const TwoListLevels = Extension.create({
  name: 'twoListLevels',
  priority: 1000,
  addKeyboardShortcuts: () => ({
    Tab: ({ editor }) => {
      const { $from } = editor.state.selection;
      let depth = 0;
      for (let level = $from.depth; level > 0; level -= 1) if ($from.node(level).type.name === 'listItem') depth += 1;
      return depth >= 2;
    },
  }),
});

/** The starter kit trimmed to the subset, which every text of the panel shares. */
export const starterOptions = (options: Pick<RichTextSchemaOptions, 'headingLevels'>): Partial<StarterKitOptions> => ({
  heading: { levels: [...options.headingLevels] },
  horizontalRule: false,
  trailingNode: false,
  link: {
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: 'https',
    isAllowedUri: (url) => isAllowedLink(url),
    HTMLAttributes: { rel: 'noopener noreferrer', target: null },
  },
});

export function richTextExtensions(options: RichTextSchemaOptions): AnyExtension[] {
  return [
    StarterKit.configure(starterOptions(options)),
    AttachmentImage.configure({ imageSource: options.imageSource, imageLabel: options.imageLabel }),
    AttachmentFile,
    EmojiShortcodes,
    TwoListLevels,
  ];
}
