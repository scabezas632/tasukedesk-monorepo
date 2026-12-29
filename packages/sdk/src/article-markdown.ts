// Generated from packages/contracts/src/article-markdown.ts by `pnpm turbo run generate`. Do not edit: change the source.
import { inlinePlainText, parseInlineMarkdown, parseMessageMarkdown, toInlineMarkdown, toMessageMarkdown, toPlainText, visitMarkdownDocument } from './message-markdown.js';
import type { MarkdownBlock, MarkdownDocument, MarkdownInline, MarkdownRejection } from './message-markdown.js';

/**
 * The markdown of an article of the academy (ADR-0170 §1): the subset of the messages (`message-markdown`, which stays as it is) with three blocks more, the first two written the way GitHub
 * writes them, so an exported article reads outside Tasuke Desk too:
 *
 * - a table: every line starts with `|`, the second one is the delimiter (`| --- |`), and every row has as many cells as the header. A cell holds inline text;
 * - a callout: a quote whose first line is `[!NOTE]`, `[!TIP]` or `[!WARNING]`. It holds what a quote does;
 * - a video: a line of its own that names a video of the product by its id, `![title](video:<id>)`. Never an address: where the video is kept may change.
 *
 * They are blocks of the article itself: never inside a list, a quote or each other. As in the messages, what is outside is refused with a reason and a line, never ignored.
 *
 * `@tasuke/sdk` carries a copy of this file, as of `message-markdown` (`pnpm turbo run generate`): it imports nothing else.
 */

export const ARTICLE_CALLOUT_KINDS = Object.freeze(['NOTE', 'TIP', 'WARNING'] as const);
export type ArticleCalloutKind = (typeof ARTICLE_CALLOUT_KINDS)[number];

/** More columns do not fit where a customer reads. */
export const MAX_ARTICLE_TABLE_COLUMNS = 8;

export type ArticleTableCell = readonly MarkdownInline[];

export interface ArticleTable {
  readonly type: 'table';
  readonly header: readonly ArticleTableCell[];
  /** Each row has as many cells as the header. */
  readonly rows: ReadonlyArray<readonly ArticleTableCell[]>;
}

export interface ArticleCallout {
  readonly type: 'callout';
  readonly kind: ArticleCalloutKind;
  readonly children: readonly MarkdownBlock[];
}

export interface ArticleVideoBlock {
  readonly type: 'video';
  readonly videoId: string;
  /** What it is about: what the button that opens it says, and the search reads. */
  readonly title: string;
}

export type ArticleBlock = MarkdownBlock | ArticleTable | ArticleCallout | ArticleVideoBlock;

export interface ArticleDocument {
  readonly blocks: readonly ArticleBlock[];
}

/** Why a text is outside the subset, besides the reasons of a message: a fixed code, never a piece of the text. */
export const ARTICLE_MARKDOWN_REJECTIONS = Object.freeze(['TABLE_ROW_LENGTH', 'TABLE_TOO_WIDE', 'TABLE_ALIGNMENT_NOT_ALLOWED', 'UNKNOWN_CALLOUT', 'EMPTY_CALLOUT', 'FILE_NOT_ALLOWED', 'VIDEO_TITLE_REQUIRED'] as const);
export type ArticleMarkdownRejection = MarkdownRejection | (typeof ARTICLE_MARKDOWN_REJECTIONS)[number];

export type ArticleParseResult =
  | { readonly ok: true; readonly document: ArticleDocument }
  | { readonly ok: false; readonly reason: ArticleMarkdownRejection; readonly line: number };

type Refusal = Extract<ArticleParseResult, { ok: false }>;
type Read<T> = { readonly ok: true; readonly block: T; readonly next: number } | Refusal;

const FENCE = /^(`{3,})[^`]*$/;
const CALLOUT = /^> ?\[!([A-Za-z]+)\][ \t]*$/;
/** A title holds no bracket that is not escaped, so two videos on a line are not one with a strange title: they are refused as images with an address of their own. */
const VIDEO = /^!\[((?:\\.|[^\\[\]])*)\]\(video:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)[ \t]*$/i;
const DELIMITER = /^\|(?:[ \t]*:?-+:?[ \t]*\|)*[ \t]*:?-+:?[ \t]*\|?[ \t]*$/;

const refused = (reason: ArticleMarkdownRejection, line: number): Refusal => ({ ok: false, reason, line });

/** Where a code block that starts at `start` ends, or the end of the text: the parser of the messages refuses one that is not closed. */
const endOfCode = (lines: readonly string[], start: number, fence: string): number => {
  const closing = new RegExp(`^\`{${String(fence.length)},}[ \\t]*$`);
  for (let at = start + 1; at < lines.length; at += 1) if (closing.test(lines[at] as string)) return at + 1;
  return lines.length;
};

/** The cells of a row, as written between its bars. A bar after a backslash is text, inside code too, as in GitHub's tables. */
const cellsOf = (line: string): string[] => {
  const inner = line.replace(/^\|/, '').replace(/[ \t]+$/, '');
  const cells: string[] = [];
  let cell = '';
  for (let at = 0; at < inner.length; at += 1) {
    const char = inner[at] as string;
    if (char === '\\' && inner[at + 1] === '|') {
      // The escape belongs to the table; the bar left alone has no meaning for the inline text.
      cell += '|';
      at += 1;
    } else if (char === '|') {
      cells.push(cell);
      cell = '';
    } else cell += char;
  }
  return (cell.trim() === '' && inner.endsWith('|') ? cells : [...cells, cell]).map((written) => written.trim());
};

const readRow = (line: string, number: number, columns: number | undefined): { readonly ok: true; readonly cells: ArticleTableCell[] } | Refusal => {
  const written = cellsOf(line);
  if (columns !== undefined && written.length !== columns) return refused('TABLE_ROW_LENGTH', number);
  if (written.length > MAX_ARTICLE_TABLE_COLUMNS) return refused('TABLE_TOO_WIDE', number);
  const cells: ArticleTableCell[] = [];
  for (const source of written) {
    const parsed = parseInlineMarkdown(source);
    if (!parsed.ok) return refused(parsed.reason, number);
    cells.push(parsed.children);
  }
  return { ok: true, cells };
};

const readTable = (lines: readonly string[], start: number): Read<ArticleTable> => {
  const delimiter = lines[start + 1] as string;
  if (delimiter.includes(':')) return refused('TABLE_ALIGNMENT_NOT_ALLOWED', start + 2);
  const header = readRow(lines[start] as string, start + 1, undefined);
  if (!header.ok) return header;
  if (cellsOf(delimiter).length !== header.cells.length) return refused('TABLE_ROW_LENGTH', start + 1);
  const rows: ArticleTableCell[][] = [];
  let next = start + 2;
  while (next < lines.length && (lines[next] as string).startsWith('|')) {
    const row = readRow(lines[next] as string, next + 1, header.cells.length);
    if (!row.ok) return row;
    rows.push(row.cells);
    next += 1;
  }
  return { ok: true, block: { type: 'table', header: header.cells, rows }, next };
};

const isKind = (kind: string): kind is ArticleCalloutKind => (ARTICLE_CALLOUT_KINDS as readonly string[]).includes(kind);

const readCallout = (lines: readonly string[], start: number, kind: string): Read<ArticleCallout> => {
  if (!isKind(kind)) return refused('UNKNOWN_CALLOUT', start + 1);
  let next = start + 1;
  while (next < lines.length && (lines[next] as string).startsWith('>')) next += 1;
  const inner = lines.slice(start + 1, next).map((line) => line.replace(/^> ?/, ''));
  const parsed = parseMessageMarkdown(inner.join('\n'));
  if (!parsed.ok) return refused(parsed.reason, start + 1 + parsed.line);
  const children = parsed.document.blocks;
  if (children.length === 0) return refused('EMPTY_CALLOUT', start + 1);
  if (children.some((block) => block.type === 'quote')) return refused('QUOTE_TOO_DEEP', start + 1);
  return { ok: true, block: { type: 'callout', kind, children }, next };
};

const readVideo = ([, title = '', videoId = '']: RegExpExecArray, start: number): Read<ArticleVideoBlock> => {
  const parsed = parseInlineMarkdown(title);
  if (!parsed.ok) return refused(parsed.reason, start + 1);
  return { ok: true, block: { type: 'video', videoId: videoId.toLowerCase(), title: inlinePlainText(parsed.children, { linkAddresses: false }).trim() }, next: start + 1 };
};

/** Parses the text of an article. A failure names the rule and the line, never the text. */
export const parseArticleMarkdown = (source: string): ArticleParseResult => {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ArticleBlock[] = [];
  let pending = 0; // where the lines still to be read as a message start
  let failure: Refusal | undefined;
  const flush = (end: number): boolean => {
    if (end > pending) {
      const parsed = parseMessageMarkdown(lines.slice(pending, end).join('\n'));
      if (parsed.ok) blocks.push(...parsed.document.blocks);
      else failure = refused(parsed.reason, pending + parsed.line);
    }
    return failure === undefined;
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] as string;
    const fence = FENCE.exec(line);
    if (fence !== null) {
      index = endOfCode(lines, index, fence[1] ?? '```');
      continue;
    }
    const callout = CALLOUT.exec(line);
    const video = VIDEO.exec(line);
    const isTable = line.startsWith('|') && DELIMITER.test(lines[index + 1] ?? '');
    if (callout === null && video === null && !isTable) {
      // A quote is read whole: what looks like a callout further down in it is its text.
      if (line.startsWith('>')) while (index + 1 < lines.length && (lines[index + 1] as string).startsWith('>')) index += 1;
      index += 1;
      continue;
    }
    if (!flush(index)) break;
    const read = callout !== null ? readCallout(lines, index, callout[1] ?? '') : video !== null ? readVideo(video, index) : readTable(lines, index);
    if (!read.ok) return read;
    blocks.push(read.block);
    index = read.next;
    pending = index;
  }
  if (failure === undefined) flush(lines.length);
  return failure ?? { ok: true, document: { blocks } };
};

/**
 * The nodes of a cell as they are written on its one line: a line break is a space, and a bar inside code or an address is escaped here, because there the inline text writes it as it is
 * (in the words it already escapes it).
 */
const forCell = (nodes: readonly MarkdownInline[]): MarkdownInline[] =>
  nodes.map((node): MarkdownInline => {
    if (node.type === 'break') return { type: 'text', value: ' ' };
    if (node.type === 'code') return { type: 'code', value: node.value.replace(/\|/g, '\\|') };
    if (node.type === 'link') return { type: 'link', href: node.href.replace(/\|/g, '%7C'), children: forCell(node.children) };
    return 'children' in node ? { ...node, children: forCell(node.children) } : node;
  });

const markdownOfCell = (cell: ArticleTableCell): string => toInlineMarkdown(forCell(cell)).trim();

const rowOf = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;

const markdownOfBlock = (block: ArticleBlock): string => {
  if (block.type === 'table') return [rowOf(block.header.map(markdownOfCell)), rowOf(block.header.map(() => '---')), ...block.rows.map((row) => rowOf(row.map(markdownOfCell)))].join('\n');
  if (block.type === 'video') return `![${toInlineMarkdown([{ type: 'text', value: block.title.replace(/\s+/g, ' ').trim() }])}](video:${block.videoId})`;
  if (block.type !== 'callout') return toMessageMarkdown({ blocks: [block] });
  const inner = toMessageMarkdown({ blocks: block.children }).split('\n');
  return [`> [!${block.kind}]`, ...inner.map((line) => (line === '' ? '>' : `> ${line}`))].join('\n');
};

/** A document written in the subset; parsing what it writes gives the same document back. The editor of the articles serializes with it. */
export const toArticleMarkdown = (document: ArticleDocument): string =>
  document.blocks
    .map(markdownOfBlock)
    .filter((written) => written !== '')
    .join('\n\n');

/** Every inline node of a document, in reading order, those of the cells and the callouts included. A video has none. */
const visitArticle = (document: ArticleDocument, visit: (node: MarkdownInline) => void): void => {
  for (const block of document.blocks) {
    if (block.type === 'video') continue;
    const blocks: readonly MarkdownBlock[] =
      block.type === 'table' ? [block.header, ...block.rows].flat().map((children): MarkdownBlock => ({ type: 'paragraph', children })) : block.type === 'callout' ? block.children : [block];
    visitMarkdownDocument({ blocks }, { inline: visit });
  }
};

/** The images an article shows, each once, in the order they appear. */
export const articleImagesOf = (document: ArticleDocument): string[] => {
  const images = new Set<string>();
  visitArticle(document, (node) => {
    if (node.type === 'image') images.add(node.attachmentId);
  });
  return [...images];
};

/** The videos an article shows, each once, in the order they appear. */
export const articleVideosOf = (document: ArticleDocument): string[] => [...new Set(document.blocks.flatMap((block) => (block.type === 'video' ? [block.videoId] : [])))];

/** What a text may not be written with although it reads: an image without words, a video without a title, and a file, which an article does not carry. Every path that writes one asks here after parsing. */
export const articleWriteRejectionOf = (document: ArticleDocument): ArticleMarkdownRejection | undefined => {
  let rejection: ArticleMarkdownRejection | undefined = document.blocks.some((block) => block.type === 'video' && block.title.trim() === '') ? 'VIDEO_TITLE_REQUIRED' : undefined;
  visitArticle(document, (node) => {
    if (node.type === 'file') rejection ??= 'FILE_NOT_ALLOWED';
    if (node.type === 'image' && node.alt.trim() === '') rejection ??= 'IMAGE_ALT_REQUIRED';
  });
  return rejection;
};

/** The words of an article without marks nor addresses, an image by its words, a video by its title and the cells of a row told apart: what the search reads and quotes. `images: false` leaves theirs out. */
export const toArticlePlainText = (document: ArticleDocument, { images = true }: { readonly images?: boolean } = {}): string => {
  const options = { linkAddresses: false, image: (alt: string): string => (images ? alt : '') };
  const plain = (value: MarkdownDocument): string => toPlainText(value, options);
  return document.blocks
    .map((block) => {
      if (block.type === 'table') return [block.header, ...block.rows].map((row) => row.map((cell) => inlinePlainText(cell, options)).filter((cell) => cell !== '').join(' · ')).join('\n');
      if (block.type === 'video') return block.title;
      return plain({ blocks: block.type === 'callout' ? block.children : [block] });
    })
    .join('\n\n');
};
