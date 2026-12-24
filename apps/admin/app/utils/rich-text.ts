import { MARKDOWN_REJECTIONS, attachmentReferencesOf, escapeMarkdownText, isAllowedHref, parseMessageMarkdown, toMessageMarkdown, toPlainText, withoutPanelRedirects } from '@tasuke/sdk';
import type { MarkdownBlock, MarkdownDocument, MarkdownInline, MarkdownList, MarkdownListItem, MarkdownMark } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';

/**
 * The visual editor's document and the closed markdown subset (ADR-0087 §2, §4). The editor (TipTap) keeps its own document while the agent writes; what is sent,
 * kept as a draft or counted is always the markdown written here from it through the SDK (`toMessageMarkdown`), never the editor's JSON. The other way, a body of
 * the subset (an undone reply, a quick reply) becomes editor content again.
 *
 * The editor's schema is wider than the subset (a pasted page may nest lists or quotes deeper, put a heading in a list item): what the subset cannot hold is
 * written as the closest thing it can, never dropped silently, and the words always survive. Every block is checked by parsing what was written: one that would
 * read back differently (a mark the parser does not close where the editor did) loses that formatting, never its text.
 */

/** The node and mark names of the editor schema (`rich-text-extensions.ts`). */
export const EDITOR_NODES = { image: 'attachmentImage', file: 'attachmentFile' } as const;

/** The types of an image the API lets a message show inline (ADR-0049 §4): any other file is inserted as a file. */
export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** Only these addresses become links (ADR-0087 §2). */
export const isAllowedLink = (href: string): boolean => isAllowedHref(href.trim());

export type HeadingLevel = 1 | 2 | 3;

/** A file uploaded for the text of a draft (`RichTextEditor`'s `upload`): what the editor needs to put it in place. */
export interface UploadedFile {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
}

/** What the visual editor holds, as its parent reads it on every change. */
export interface RichTextState {
  readonly markdown: string;
  /** Characters of the markdown, as the API counts them. */
  readonly length: number;
  readonly over: boolean;
  /** No words and no file in the text. */
  readonly blank: boolean;
}

export interface EditorMarkdown {
  readonly markdown: string;
  readonly document: MarkdownDocument;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Editor → subset

const MARK_OF: Readonly<Record<string, MarkdownMark>> = { bold: 'strong', italic: 'emphasis', underline: 'underline', strike: 'strike' };
/** The order marks nest in, outermost first: a link holds formatted text, never the other way round. */
const MARK_ORDER = ['link', 'strong', 'emphasis', 'underline', 'strike'] as const;
type Wrap = { readonly type: (typeof MARK_ORDER)[number]; readonly href?: string };

type Run =
  | { readonly kind: 'text'; readonly value: string; readonly code: boolean; readonly wraps: readonly Wrap[] }
  | { readonly kind: 'break'; readonly wraps: readonly Wrap[] }
  | { readonly kind: 'leaf'; readonly node: MarkdownInline };

const wrapsOf = (marks: JSONContent['marks']): { wraps: Wrap[]; code: boolean } => {
  const wraps: Wrap[] = [];
  let code = false;
  for (const mark of marks ?? []) {
    if (mark.type === 'code') code = true;
    else if (mark.type === 'link') {
      const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href.trim() : '';
      if (isAllowedLink(href)) wraps.push({ type: 'link', href });
    } else {
      const type = MARK_OF[mark.type];
      if (type !== undefined) wraps.push({ type });
    }
  }
  return { wraps: wraps.sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type)), code };
};

const runsOf = (nodes: readonly JSONContent[]): Run[] =>
  nodes.flatMap((node): Run[] => {
    switch (node.type) {
      case 'text': {
        const { wraps, code } = wrapsOf(node.marks);
        return node.text === undefined || node.text === '' ? [] : [{ kind: 'text', value: node.text, code, wraps }];
      }
      case 'hardBreak':
        return [{ kind: 'break', wraps: wrapsOf(node.marks).wraps.filter((wrap) => wrap.type !== 'link') }];
      case EDITOR_NODES.image: {
        const attachmentId = String(node.attrs?.attachmentId ?? '');
        return attachmentId === '' ? [] : [{ kind: 'leaf', node: { type: 'image', attachmentId, alt: String(node.attrs?.alt ?? '') } }];
      }
      case EDITOR_NODES.file: {
        const attachmentId = String(node.attrs?.attachmentId ?? '');
        return attachmentId === '' ? [] : [{ kind: 'leaf', node: { type: 'file', attachmentId, name: String(node.attrs?.name ?? '') } }];
      }
      default:
        return runsOf(node.content ?? []); // an inline node the subset does not know: its text
    }
  });

const sameWrap = (a: Wrap, b: Wrap): boolean => a.type === b.type && a.href === b.href;

/** The flat runs of the editor as the nested inline tree of the subset; neighbouring text and code are merged. */
const nest = (runs: readonly Run[]): MarkdownInline[] => {
  const out: MarkdownInline[] = [];
  const push = (node: MarkdownInline): void => {
    const last = out[out.length - 1];
    if (node.type === 'text' && last?.type === 'text') out[out.length - 1] = { type: 'text', value: last.value + node.value };
    else if (node.type === 'code' && last?.type === 'code') out[out.length - 1] = { type: 'code', value: last.value + node.value };
    else out.push(node);
  };
  let index = 0;
  while (index < runs.length) {
    const run = runs[index] as Run;
    const outer = run.kind === 'leaf' ? undefined : run.wraps[0];
    if (outer === undefined) {
      if (run.kind === 'leaf') push(run.node);
      else if (run.kind === 'break') push({ type: 'break' });
      else push(run.code ? { type: 'code', value: run.value } : { type: 'text', value: run.value });
      index += 1;
      continue;
    }
    const group: Run[] = [];
    while (index < runs.length) {
      const next = runs[index] as Run;
      if (next.kind === 'leaf' || !next.wraps.some((wrap) => sameWrap(wrap, outer))) break;
      group.push({ ...next, wraps: next.wraps.filter((wrap) => !sameWrap(wrap, outer)) });
      index += 1;
    }
    const children = nest(group);
    if (outer.type === 'link') {
      // The subset needs visible words in a link: a link around nothing but spaces or a line break is its words alone.
      if (toPlainText({ blocks: [{ type: 'paragraph', children }] }).trim() === '') children.forEach(push);
      else push({ type: 'link', href: outer.href ?? '', children });
    } else push({ type: outer.type, children });
  }
  return out;
};

const isBlankRun = (run: Run): boolean => run.kind === 'break' || (run.kind === 'text' && !run.code && run.value.trim() === '');

/** A line break before the first words of a block or after its last ones shows nothing, and the parser would not read it back: the block would lose its formatting. */
const withoutEdgeBreaks = (runs: readonly Run[]): readonly Run[] => {
  const first = runs.findIndex((run) => !isBlankRun(run));
  if (first < 0) return [];
  const last = runs.findLastIndex((run) => !isBlankRun(run));
  const from = runs.slice(0, first).findLastIndex((run) => run.kind === 'break') + 1;
  const trailing = runs.slice(last + 1).findIndex((run) => run.kind === 'break');
  return runs.slice(from, trailing < 0 ? runs.length : last + 1 + trailing);
};

/** The words of a text block of the editor as the inline text of the subset. */
export const inlinesOf = (nodes: readonly JSONContent[]): MarkdownInline[] => nest(withoutEdgeBreaks(runsOf(nodes)));

const isBlankInline = (nodes: readonly MarkdownInline[]): boolean =>
  nodes.every((node) => (node.type === 'text' ? node.value.trim() === '' : node.type === 'break' ? true : node.type === 'code' ? node.value === '' : 'children' in node ? isBlankInline(node.children) : false));

const textOfCode = (node: JSONContent): string => (node.content ?? []).map((child) => child.text ?? '').join('');

/** What a list item holds besides its first lines and its nested list, as more lines of its text. */
const linesOfBlock = (node: JSONContent): MarkdownInline[][] => {
  switch (node.type) {
    case 'paragraph':
    case 'heading':
      return [inlinesOf(node.content ?? [])];
    case 'codeBlock':
      return textOfCode(node)
        .split('\n')
        .map((line) => [{ type: 'text', value: line }]);
    default:
      return (node.content ?? []).flatMap(linesOfBlock);
  }
};

const isList = (node: JSONContent): boolean => node.type === 'bulletList' || node.type === 'orderedList';

const joinLines = (lines: readonly MarkdownInline[][]): MarkdownInline[] =>
  lines.filter((line) => !isBlankInline(line)).flatMap((line, position) => (position === 0 ? line : [{ type: 'break' }, ...line]));

/** The items of a list at `level` (1 or 2): a deeper list's items come up to the second level, after the item that held them. */
const itemsOf = (list: JSONContent, level: number): MarkdownListItem[] =>
  (list.content ?? []).flatMap((item): MarkdownListItem[] => {
    const parts = item.content ?? [];
    const children = joinLines(parts.filter((part) => !isList(part)).flatMap(linesOfBlock));
    const nested = parts.filter(isList);
    if (level >= 2) return [{ children, list: null }, ...nested.flatMap((inner) => itemsOf(inner, 2))];
    const first = nested[0];
    const inner = first === undefined ? [] : nested.flatMap((each) => itemsOf(each, 2));
    return [{ children, list: first === undefined || inner.length === 0 ? null : { type: 'list', ordered: first.type === 'orderedList', start: startOf(first), items: inner } }];
  });

const startOf = (list: JSONContent): number => {
  const start = Number(list.attrs?.start ?? 1);
  return list.type === 'orderedList' && Number.isInteger(start) && start >= 0 && start <= 999_999_999 ? start : 1;
};

const LANGUAGE = /^[A-Za-z0-9_+#.-]*$/;

/** The blocks of the editor as those of the subset; `inQuote`: they already sit in a quote, which holds no other. */
export const blocksOf = (nodes: readonly JSONContent[], inQuote: boolean): MarkdownBlock[] =>
  nodes.flatMap((node): MarkdownBlock[] => {
    switch (node.type) {
      case 'paragraph': {
        const children = inlinesOf(node.content ?? []);
        return isBlankInline(children) ? [] : [{ type: 'paragraph', children }];
      }
      case 'heading': {
        const children = inlinesOf(node.content ?? []);
        if (isBlankInline(children)) return [];
        const level = Math.min(3, Math.max(1, Number(node.attrs?.level ?? 1))) as HeadingLevel;
        // A heading of an image alone has no words to be a heading with: it is a paragraph.
        const words = toPlainText({ blocks: [{ type: 'paragraph', children: children.filter((child) => child.type !== 'image' && child.type !== 'file') }] }).trim();
        return [words === '' ? { type: 'paragraph', children } : { type: 'heading', level, children }];
      }
      case 'bulletList':
      case 'orderedList': {
        const items = itemsOf(node, 1);
        return items.length === 0 ? [] : [{ type: 'list', ordered: node.type === 'orderedList', start: startOf(node), items }];
      }
      case 'blockquote': {
        const children = blocksOf(node.content ?? [], true);
        if (inQuote) return children; // one level of quote in the subset: a quote inside it is part of it
        return children.length === 0 ? [] : [{ type: 'quote', children }];
      }
      case 'codeBlock': {
        const value = textOfCode(node).replace(/\n+$/, '');
        const language = typeof node.attrs?.language === 'string' && LANGUAGE.test(node.attrs.language) ? node.attrs.language : '';
        return value.trim() === '' ? [] : [{ type: 'codeBlock', language, value }];
      }
      default:
        return blocksOf(node.content ?? [], inQuote);
    }
  });

// The fallbacks for a block whose markdown would not read back as written, from the least to the most formatting lost.

const mapInlines = (block: MarkdownBlock, map: (nodes: readonly MarkdownInline[]) => MarkdownInline[]): MarkdownBlock => {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
      return { ...block, children: map(block.children) };
    case 'list': {
      const mapList = (list: MarkdownList): MarkdownList => ({ ...list, items: list.items.map((item) => ({ children: map(item.children), list: item.list === null ? null : mapList(item.list) })) });
      return mapList(block);
    }
    case 'quote':
      return { ...block, children: block.children.map((child) => mapInlines(child, map)) };
    case 'codeBlock':
      return block;
  }
};

const isMark = (node: MarkdownInline): node is Extract<MarkdownInline, { type: MarkdownMark }> => node.type === 'strong' || node.type === 'emphasis' || node.type === 'underline' || node.type === 'strike';
const PUNCTUATION = /[\p{P}\p{S}]+$/u;
const LEADING_PUNCTUATION = /^[\p{P}\p{S}]+/u;

/** Punctuation at the edges of a mark goes outside it: `**a.**b` is no strong text for the parser, `**a**.b` is. */
const punctuationOutside = (nodes: readonly MarkdownInline[]): MarkdownInline[] =>
  nodes.flatMap((node): MarkdownInline[] => {
    if (node.type === 'link') return [{ ...node, children: punctuationOutside(node.children) }];
    if (!isMark(node)) return [node];
    const children = punctuationOutside(node.children);
    const first = children[0];
    const last = children[children.length - 1];
    const plain = children.every((child) => child.type === 'text') ? children.map((child) => (child.type === 'text' ? child.value : '')).join('') : undefined;
    const before = first?.type === 'text' ? (LEADING_PUNCTUATION.exec(first.value)?.[0] ?? '') : '';
    if (plain !== undefined && before.length >= plain.length) return [{ type: 'text', value: plain }]; // nothing but punctuation: no mark to keep
    const after = last?.type === 'text' ? (PUNCTUATION.exec(last.value)?.[0] ?? '') : '';
    const inner = children
      .map((child, position): MarkdownInline => {
        if (child.type !== 'text') return child;
        const from = position === 0 ? before.length : 0;
        const to = position === children.length - 1 ? child.value.length - after.length : child.value.length;
        return { type: 'text', value: child.value.slice(from, to) };
      })
      .filter((child) => child.type !== 'text' || child.value !== '');
    const edge = (value: string): MarkdownInline[] => (value === '' ? [] : [{ type: 'text', value }]);
    return [...edge(before), { ...node, children: inner }, ...edge(after)];
  });

/** A mark inside another mark gives its words to the outer one. */
const outermostMarks = (nodes: readonly MarkdownInline[], inside = false): MarkdownInline[] =>
  nodes.flatMap((node): MarkdownInline[] => {
    if (node.type === 'link') return [{ ...node, children: outermostMarks(node.children, inside) }];
    if (!isMark(node)) return [node];
    const children = outermostMarks(node.children, true);
    return inside ? children : [{ ...node, children }];
  });

const withoutMarks = (nodes: readonly MarkdownInline[]): MarkdownInline[] =>
  nodes.flatMap((node): MarkdownInline[] => (node.type === 'link' ? [{ ...node, children: withoutMarks(node.children) }] : isMark(node) ? withoutMarks(node.children) : [node]));

const readsBack = (block: MarkdownBlock): boolean => {
  const markdown = toMessageMarkdown({ blocks: [block] });
  const parsed = parseMessageMarkdown(markdown);
  return parsed.ok && toMessageMarkdown(parsed.document) === markdown;
};

/** What an inline text loses, from the least to the most, until it reads back as written. */
export const INLINE_FALLBACKS: ReadonlyArray<(nodes: readonly MarkdownInline[]) => MarkdownInline[]> = [punctuationOutside, (nodes) => outermostMarks(punctuationOutside(nodes)), withoutMarks];

/** The block, or the closest one whose markdown reads back as written. */
export const steady = (block: MarkdownBlock): MarkdownBlock => {
  if (readsBack(block)) return block;
  for (const fallback of INLINE_FALLBACKS) {
    const next = mapInlines(block, fallback);
    if (readsBack(next)) return next;
  }
  return { type: 'paragraph', children: [{ type: 'text', value: toPlainText({ blocks: [block] }) }] };
};

/**
 * The editor's document (`editor.getJSON()`) as a document of the subset and its markdown, the one form that is counted, kept and sent. With `panelOrigin` (the origin
 * the panel is served from), a link copied from a message shown in the panel leads where its redirect page leads, not to the page (ADR-0108 §8): the customer has no
 * session to open it.
 */
export function editorMarkdown(content: JSONContent, panelOrigin?: string): EditorMarkdown {
  const written = blocksOf(content.content ?? [], false);
  const blocks = (panelOrigin === undefined ? written : withoutPanelRedirects({ blocks: written }, panelOrigin).blocks).map(steady);
  const markdown = toMessageMarkdown({ blocks });
  const parsed = parseMessageMarkdown(markdown);
  if (parsed.ok) return { markdown, document: parsed.document };
  // Never expected: every block reads back on its own. The words still go, as literal text.
  const literal = escapeMarkdownText(toPlainText({ blocks }));
  const again = parseMessageMarkdown(literal);
  return { markdown: literal, document: again.ok ? again.document : { blocks: [] } };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Subset → editor

const MARK_NAME: Readonly<Record<MarkdownMark, string>> = { strong: 'bold', emphasis: 'italic', underline: 'underline', strike: 'strike' };
type EditorMark = NonNullable<JSONContent['marks']>[number];

/** The inline text of the subset as the editor's. */
export const contentOfInlines = (nodes: readonly MarkdownInline[], marks: readonly EditorMark[] = []): JSONContent[] =>
  nodes.flatMap((node): JSONContent[] => {
    const marked = (json: JSONContent): JSONContent => (marks.length === 0 ? json : { ...json, marks: [...marks] });
    switch (node.type) {
      case 'text':
        return node.value === '' ? [] : [marked({ type: 'text', text: node.value })];
      case 'break':
        return [{ type: 'hardBreak' }];
      case 'code':
        return node.value === '' ? [] : [{ type: 'text', text: node.value, marks: [{ type: 'code' }] }];
      case 'link':
        return contentOfInlines(node.children, [...marks, { type: 'link', attrs: { href: node.href } }]);
      case 'image':
        return [{ type: EDITOR_NODES.image, attrs: { attachmentId: node.attachmentId, alt: node.alt } }];
      case 'file':
        return [{ type: EDITOR_NODES.file, attrs: { attachmentId: node.attachmentId, name: node.name } }];
      default:
        return contentOfInlines(node.children, [...marks, { type: MARK_NAME[node.type] }]);
    }
  });

const textblock = (type: string, children: readonly MarkdownInline[], attrs?: Record<string, unknown>): JSONContent => {
  const content = contentOfInlines(children);
  return { type, ...(attrs === undefined ? {} : { attrs }), ...(content.length === 0 ? {} : { content }) };
};

const contentOfList = (list: MarkdownList): JSONContent => ({
  type: list.ordered ? 'orderedList' : 'bulletList',
  ...(list.ordered ? { attrs: { start: list.start } } : {}),
  content: list.items.map((item) => ({ type: 'listItem', content: [textblock('paragraph', item.children), ...(item.list === null ? [] : [contentOfList(item.list)])] })),
});

export interface ContentOptions {
  /** The heading levels the surface offers; a heading of another level takes the next one it does (the signature has no level 1, ADR-0087 §4). */
  readonly headingLevels?: readonly HeadingLevel[];
}

const levelFor = (level: HeadingLevel, levels: readonly HeadingLevel[]): HeadingLevel | undefined => {
  const sorted = [...levels].sort();
  return sorted.find((candidate) => candidate >= level) ?? sorted[sorted.length - 1];
};

/** The blocks of the subset as the editor's. */
export const contentOfBlocks = (blocks: readonly MarkdownBlock[], options: ContentOptions): JSONContent[] =>
  blocks.map((block): JSONContent => {
    switch (block.type) {
      case 'paragraph':
        return textblock('paragraph', block.children);
      case 'heading': {
        const level = levelFor(block.level, options.headingLevels ?? [1, 2, 3]);
        return level === undefined ? textblock('paragraph', block.children) : textblock('heading', block.children, { level });
      }
      case 'list':
        return contentOfList(block);
      case 'quote':
        return { type: 'blockquote', content: contentOfBlocks(block.children, options) };
      case 'codeBlock':
        return { type: 'codeBlock', attrs: { language: block.language === '' ? null : block.language }, ...(block.value === '' ? {} : { content: [{ type: 'text', text: block.value }] }) };
    }
  });

/** A document of the subset as the editor's content (a `doc` node). */
export function contentOfDocument(document: MarkdownDocument, options: ContentOptions = {}): JSONContent {
  const content = contentOfBlocks(document.blocks, options);
  return { type: 'doc', content: content.length === 0 ? [{ type: 'paragraph' }] : content };
}

/** Text that is no markdown of the subset, as editor content that shows it literally: `**x**` stays two asterisks around an x. */
export function contentOfPlainText(text: string, options: ContentOptions = {}): JSONContent {
  const parsed = parseMessageMarkdown(escapeMarkdownText(text));
  return contentOfDocument(parsed.ok ? parsed.document : { blocks: [] }, options);
}

/** A body of the subset as editor content; one that does not parse (it should never happen) is taken as literal text. */
export function contentOfMarkdown(markdown: string, options: ContentOptions = {}): JSONContent {
  const parsed = parseMessageMarkdown(markdown);
  return parsed.ok ? contentOfDocument(parsed.document, options) : contentOfPlainText(markdown, options);
}

/**
 * A stored body back in the editor (an undone reply, ADR-0087 §4): a MARKDOWN one as its content, a PLAIN one (written before this change) escaped so that it
 * reads as the same literal text. References to files the draft does not hold (`known`) come back as their words.
 */
export function contentOfBody(body: string, format: 'PLAIN' | 'MARKDOWN', known: ReadonlySet<string>, options: ContentOptions = {}): JSONContent {
  const parsed = parseMessageMarkdown(format === 'MARKDOWN' ? body : escapeMarkdownText(body));
  const literal = parsed.ok ? undefined : parseMessageMarkdown(escapeMarkdownText(body));
  const document = parsed.ok ? parsed.document : literal?.ok === true ? literal.document : { blocks: [] };
  return contentOfDocument(attachmentsAsText(document, known), options);
}

/** A markdown body to send, with references to files the message does not carry (`known`) as their words: the API refuses any other (ADR-0087 §2). */
export function withKnownAttachments(markdown: string, known: ReadonlySet<string>): string {
  const parsed = parseMessageMarkdown(markdown);
  if (!parsed.ok) return markdown;
  const references = attachmentReferencesOf(parsed.document);
  if ([...references.images, ...references.files].every((id) => known.has(id))) return markdown;
  return toMessageMarkdown(attachmentsAsText(parsed.document, known));
}

/** References to files the draft does not hold (`known`) as their words: the alt of an image, the name of a file. An undone reply comes back without its files. */
export function attachmentsAsText(document: MarkdownDocument, known: ReadonlySet<string>): MarkdownDocument {
  const map = (nodes: readonly MarkdownInline[]): MarkdownInline[] =>
    nodes.flatMap((node): MarkdownInline[] => {
      if (node.type === 'image') return known.has(node.attachmentId) ? [node] : node.alt === '' ? [] : [{ type: 'text', value: node.alt }];
      if (node.type === 'file') return known.has(node.attachmentId) ? [node] : node.name === '' ? [] : [{ type: 'text', value: node.name }];
      return 'children' in node ? [{ ...node, children: map(node.children) }] : [node];
    });
  return { blocks: document.blocks.map((block) => mapInlines(block, map)) };
}

/** A stored markdown body as its words (a list's excerpt): links without their address, images by their alt; one that does not parse as it is. */
export function wordsOfMarkdown(markdown: string): string {
  const parsed = parseMessageMarkdown(markdown);
  return parsed.ok ? toPlainText(parsed.document, { linkAddresses: false, image: (alt) => alt }) : markdown;
}

/** The files a stored markdown body shows in its place (images and files); none for one that does not parse. */
export function inlineAttachmentIds(markdown: string): Set<string> {
  const parsed = parseMessageMarkdown(markdown);
  if (!parsed.ok) return new Set();
  const references = attachmentReferencesOf(parsed.document);
  return new Set([...references.images, ...references.files]);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Paste

/**
 * Pasted HTML before the editor reads it (ADR-0087 §4: tables become text). The editor's schema has no table, so the words of each cell would run into the next
 * one: a ` · ` goes between cells and a line break ends each row. The rest (colours, fonts, unknown tags) the schema drops by itself.
 */
export function pastedHtmlForSubset(html: string): string {
  return html.replace(/<\/t([dh])>(\s*)(?=<t[dh][\s>])/gi, ' · </t$1>$2').replace(/<\/t([dh])>(\s*)(?=<\/tr>)/gi, '<br></t$1>$2');
}

const IMAGE_TAG = /<img\b[^>]*>/gi;
const SOURCE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

/**
 * The images of pasted HTML: those carried as data (`data:image/…`, a screenshot pasted from Docs or Outlook), to be uploaded as pending files, and how many are
 * remote addresses, which are dropped with a notice and never fetched. An image copied from this editor (`data-attachment-id`) is neither: the editor keeps it.
 */
export function pastedImageSources(html: string): { data: string[]; remote: number } {
  const data: string[] = [];
  let remote = 0;
  for (const tag of html.match(IMAGE_TAG) ?? []) {
    if (/\bdata-attachment-id\s*=/i.test(tag)) continue;
    const match = SOURCE.exec(tag);
    const source = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
    if (/^data:image\//i.test(source)) data.push(source);
    else if (source !== '') remote += 1;
  }
  return { data, remote };
}

/** A `data:` image as a file to upload; `undefined` for one that is not base64 data. No network is involved. */
export function fileOfDataUrl(source: string, name: string): File | undefined {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(source);
  if (match === null) return undefined;
  const type = (match[1] ?? '').toLowerCase();
  const binary = atob((match[2] ?? '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const extension = type.split('/')[1]?.replace('jpeg', 'jpg').replace(/\+.*$/, '') ?? 'png';
  return new File([bytes], `${name}.${extension}`, { type });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Emojis (ADR-0087 §2: the character is stored, never the short name)

export interface Emoji {
  readonly name: string;
  readonly char: string;
}

/** A compact built-in set, by the short names people type between colons. */
export const EMOJIS: readonly Emoji[] = [
  { name: 'smile', char: '😄' },
  { name: 'grinning', char: '😀' },
  { name: 'wink', char: '😉' },
  { name: 'blush', char: '😊' },
  { name: 'joy', char: '😂' },
  { name: 'slightly_smiling_face', char: '🙂' },
  { name: 'thinking', char: '🤔' },
  { name: 'neutral_face', char: '😐' },
  { name: 'confused', char: '😕' },
  { name: 'cry', char: '😢' },
  { name: 'sweat_smile', char: '😅' },
  { name: 'pray', char: '🙏' },
  { name: 'clap', char: '👏' },
  { name: 'raised_hands', char: '🙌' },
  { name: 'wave', char: '👋' },
  { name: 'thumbsup', char: '👍' },
  { name: 'thumbsdown', char: '👎' },
  { name: 'ok_hand', char: '👌' },
  { name: 'point_right', char: '👉' },
  { name: 'muscle', char: '💪' },
  { name: 'heart', char: '❤️' },
  { name: 'tada', char: '🎉' },
  { name: 'sparkles', char: '✨' },
  { name: 'fire', char: '🔥' },
  { name: 'rocket', char: '🚀' },
  { name: 'star', char: '⭐' },
  { name: 'white_check_mark', char: '✅' },
  { name: 'x', char: '❌' },
  { name: 'warning', char: '⚠️' },
  { name: 'question', char: '❓' },
  { name: 'exclamation', char: '❗' },
  { name: 'bulb', char: '💡' },
  { name: 'memo', char: '📝' },
  { name: 'paperclip', char: '📎' },
  { name: 'calendar', char: '📅' },
  { name: 'clock', char: '🕒' },
  { name: 'hourglass', char: '⏳' },
  { name: 'email', char: '📧' },
  { name: 'phone', char: '📞' },
  { name: 'lock', char: '🔒' },
  { name: 'key', char: '🔑' },
  { name: 'gear', char: '⚙️' },
  { name: 'wrench', char: '🔧' },
  { name: 'bug', char: '🐛' },
  { name: 'eyes', char: '👀' },
  { name: 'coffee', char: '☕' },
];

const BY_NAME = new Map(EMOJIS.map((emoji) => [emoji.name, emoji.char]));

/** The character of a short name (`smile` → 😄), or `undefined`. */
export const emojiFor = (name: string): string | undefined => BY_NAME.get(name.toLowerCase());

/** The emojis whose short name starts with what was typed, then those that contain it; all of them for an empty search. */
export function emojisMatching(query: string): Emoji[] {
  const wanted = query.trim().toLowerCase().replace(/^:|:$/g, '');
  if (wanted === '') return [...EMOJIS];
  return [...EMOJIS.filter((emoji) => emoji.name.startsWith(wanted)), ...EMOJIS.filter((emoji) => !emoji.name.startsWith(wanted) && emoji.name.includes(wanted))];
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Refusals

/** Why the API refuses a body of the subset (ADR-0087 §2): outside the subset, or a reference to a file that is not the body's own, no inline image or not available. */
export const BODY_REJECTIONS: readonly string[] = [...MARKDOWN_REJECTIONS, 'ATTACHMENT_NOT_LISTED', 'ATTACHMENT_NOT_INLINE_IMAGE', 'ATTACHMENT_NOT_AVAILABLE'];

/**
 * The copy of the reason a body was refused: the surface's own (`scope`, a signature's field in code, a quick reply's file still in its text) first, then the
 * editor's (`tickets.editor.reasons`); `undefined` for a reason with no copy, which the caller says by its code.
 */
export function bodyReasonKey(reason: string | undefined, scope: string, hasMessage: (key: string) => boolean): string | undefined {
  if (reason === undefined) return undefined;
  return [`${scope}.${reason}`, `tickets.editor.reasons.${reason}`].find(hasMessage);
}
