import { attachmentReferencesOf, mapMarkdownDocument, MAX_MARKDOWN_MESSAGE_BODY, parseMessageMarkdown, toMessageMarkdown, toPlainText, writeRejectionOf } from '@tasuke/contracts/message-markdown';
import type { MarkdownBlock, MarkdownDocument, MarkdownInline, MarkdownList, MarkdownListItem, MarkdownRejection, MessageBodyFormat, PlainTextOptions } from '@tasuke/contracts/message-markdown';
import { Err, Ok } from './result.js';
import type { Result } from './result.js';

export { MESSAGE_BODY_FORMATS } from '@tasuke/contracts/message-markdown';
export type { MarkdownDocument, MessageBodyFormat } from '@tasuke/contracts/message-markdown';

/** ADR-0087 §1: the limit of a MARKDOWN body, on the stored markdown; the one number the contracts and the panel's counter read too. */
export const MAX_MARKDOWN_BODY = MAX_MARKDOWN_MESSAGE_BODY;

/** Why a markdown body is refused: a rule of the subset, or a reference to a file its owner does not carry (ADR-0087 §2, «Integridad de adjuntos»). */
export type MarkdownBodyRejection = MarkdownRejection | 'ATTACHMENT_NOT_LISTED';

/** The files a body shows inline (images) and names inline (files), each once, in body order. */
export interface InlineReferences {
  readonly images: readonly string[];
  readonly files: readonly string[];
}

/**
 * A markdown body of the subset whose every `attachment:` reference is one of `attachmentIds`, the files of the same owner (the message, the signature or the
 * quick reply). Whether a referenced image is one a browser shows inline is the caller's to check: it needs the files' rows. The check of a body being written,
 * so it also refuses what only a stored body may hold (`writeRejectionOf`); a stored body is read with `documentOf`, never through here.
 */
export function checkMarkdownBody(body: string, attachmentIds: readonly string[]): Result<{ document: MarkdownDocument; references: InlineReferences }, MarkdownBodyRejection> {
  const parsed = parseMessageMarkdown(body);
  if (!parsed.ok) return Err(parsed.reason);
  const rejection = writeRejectionOf(parsed.document);
  if (rejection !== undefined) return Err(rejection);
  const references = attachmentReferencesOf(parsed.document);
  if ([...references.images, ...references.files].some((id) => !attachmentIds.includes(id))) return Err('ATTACHMENT_NOT_LISTED');
  return Ok({ document: parsed.document, references });
}

/**
 * The plain text of a stored body (ADR-0087 §7, §8): a PLAIN body as it is; a MARKDOWN one derived from its document. A stored markdown body was checked when
 * it was written, so one that no longer parses is a broken store: a fault.
 */
export function plainTextOf(body: string, format: MessageBodyFormat, options: PlainTextOptions = {}): string {
  if (format === 'PLAIN') return body;
  return toPlainText(documentOf(body), options);
}

/** The document of a stored MARKDOWN body; one that does not parse is a broken store, a fault and not an outcome. */
export function documentOf(body: string): MarkdownDocument {
  const parsed = parseMessageMarkdown(body);
  if (!parsed.ok) throw new Error(`A stored markdown body does not parse: ${parsed.reason}`);
  return parsed.document;
}

/** ADR-0087 §9: the form the text search indexes, markdown without marks, with the text of the images and the names of the files, no link addresses. */
export function searchTextOf(body: string, format: MessageBodyFormat): string {
  return plainTextOf(body, format, { image: (alt) => alt, linkAddresses: false });
}

/** The inline references of a stored body: none for a PLAIN one. */
export function inlineReferencesOf(body: string, format: MessageBodyFormat): InlineReferences {
  return format === 'PLAIN' ? { images: [], files: [] } : attachmentReferencesOf(documentOf(body));
}

/** Whether a run of inline nodes reads as anything: what a reader sees, no link address. */
export const isVisibleInline = (nodes: readonly MarkdownInline[]): boolean => toPlainText({ blocks: [{ type: 'paragraph', children: nodes }] }, { linkAddresses: false }).trim() !== '';

/** What a filled inline run keeps: empty texts and code spans go, a mark left with nothing goes, and so does a line left with nothing. */
const withoutEmptied = (nodes: readonly MarkdownInline[]): MarkdownInline[] => {
  const lines: MarkdownInline[][] = [[]];
  for (const node of nodes) {
    if (node.type === 'break') lines.push([]);
    else if ((node.type === 'text' && node.value !== '') || (node.type === 'code' && node.value.trim() !== '') || node.type === 'image' || node.type === 'file') lines[lines.length - 1]?.push(node);
    else if ('children' in node) {
      const children = withoutEmptied(node.children);
      if (children.length > 0) lines[lines.length - 1]?.push({ ...node, children });
    }
  }
  return lines.filter(isVisibleInline).flatMap((line, position) => (position === 0 ? line : [{ type: 'break' as const }, ...line]));
};

type InlineRun = (nodes: readonly MarkdownInline[]) => MarkdownInline[];

const listWithoutEmptied = (list: MarkdownList, run: InlineRun): MarkdownList | undefined => {
  const items = list.items.flatMap((item): MarkdownListItem[] => {
    const children = run(item.children);
    const nested = item.list === null ? undefined : listWithoutEmptied(item.list, run);
    return children.length === 0 && nested === undefined ? [] : [{ children, list: nested ?? null }];
  });
  return items.length === 0 ? undefined : { ...list, items };
};

/** The blocks without what a filled or rewritten run left empty: a heading, a list item, a quote, a code block with nothing. */
export const blocksWithoutEmptied = (blocks: readonly MarkdownBlock[], run: InlineRun = withoutEmptied): MarkdownBlock[] =>
  blocks.flatMap((block): MarkdownBlock[] => {
    switch (block.type) {
      case 'paragraph':
      case 'heading': {
        const children = run(block.children);
        return children.length === 0 ? [] : [{ ...block, children }];
      }
      case 'list': {
        const list = listWithoutEmptied(block, run);
        return list === undefined ? [] : [list];
      }
      case 'quote': {
        const children = blocksWithoutEmptied(block.children, run);
        return children.length === 0 ? [] : [{ type: 'quote', children }];
      }
      case 'codeBlock':
        return block.value.trim() === '' ? [] : [block];
    }
  });

/** A filled run with what taking a reference out leaves behind closed: neighbouring texts joined, one space at their seam, none at the edges of a line. */
const withoutGaps: InlineRun = (nodes) => {
  const joined: MarkdownInline[] = [];
  for (const node of withoutEmptied(nodes)) {
    const last = joined.at(-1);
    if (node.type === 'text' && last?.type === 'text') joined[joined.length - 1] = { type: 'text', value: last.value.endsWith(' ') ? last.value + node.value.replace(/^ +/, '') : last.value + node.value };
    else joined.push(node);
  }
  return joined.flatMap((node, position): MarkdownInline[] => {
    if (node.type !== 'text') return [node];
    const startsLine = position === 0 || joined[position - 1]?.type === 'break';
    const endsLine = position === joined.length - 1 || joined[position + 1]?.type === 'break';
    const started = startsLine ? node.value.replace(/^[ \t]+/, '') : node.value;
    const value = endsLine ? started.replace(/[ \t]+$/, '') : started;
    return value === '' ? [] : [{ type: 'text', value }];
  });
};

/**
 * ADR-0072 §8 (decision D1): a stored markdown body without its references to `attachmentIds`, the files whose retention ran out. An image goes with its alt as
 * a file goes with its name, whoever wrote it: the panel fills an alt from the file's base name, so it can hold that name, and no reader can tell one from the
 * other. Clients treat a file a body does not reference as listed under the message, which shows «Adjunto expirado» with its type and size from their own i18n,
 * so no word of that state is ever stored. What the reference leaves empty goes too (a mark, a line, a heading, a list item, a quote). A body that references
 * none of them comes back exactly as it is; `null` for one that does not parse (a broken store: there is no reference to find in it).
 */
export function withoutAttachmentReferences(markdown: string, attachmentIds: ReadonlySet<string>): string | null {
  const parsed = parseMessageMarkdown(markdown);
  if (!parsed.ok) return null;
  const { images, files } = attachmentReferencesOf(parsed.document);
  if (![...images, ...files].some((id) => attachmentIds.has(id))) return markdown;
  const rewritten = mapMarkdownDocument(parsed.document, {
    inline: (node): MarkdownInline => ((node.type === 'image' || node.type === 'file') && attachmentIds.has(node.attachmentId) ? { type: 'text', value: '' } : node),
  });
  return toMessageMarkdown({ blocks: blocksWithoutEmptied(rewritten.blocks, withoutGaps) });
}

/**
 * ADR-0035 §5, ADR-0105 §4: the plain text of a stored MARKDOWN body without any of its images and files, the alt or name they read as included, and without
 * what they leave empty: what a copy on another ticket says, which carries no file. A body that does not parse is a broken store: a fault, as `documentOf`.
 */
export function plainTextWithoutReferencesOf(markdown: string): string {
  const rewritten = mapMarkdownDocument(documentOf(markdown), { inline: (node): MarkdownInline => (node.type === 'image' || node.type === 'file' ? { type: 'text', value: '' } : node) });
  return toPlainText({ blocks: blocksWithoutEmptied(rewritten.blocks, withoutGaps) });
}

/** Where an `[image: X]` marker stands in a PLAIN body (ADR-0073 §1). */
export interface ImageMarker {
  readonly start: number;
  readonly length: number;
}

/** Where a link stands in a PLAIN body (ADR-0108 §4): its text, and the span right after it the panel hides (` <url>`). */
export interface LinkSpan {
  readonly start: number;
  readonly length: number;
  readonly hiddenStart: number;
  readonly hiddenLength: number;
}

/** Where a data table stands in a PLAIN body (ADR-0137 §5): its text, written in columns. */
export interface TableSpan {
  readonly start: number;
  readonly length: number;
}

/** A piece of a body: its offset and length, UTF-16 code units. */
export interface TextSpan {
  readonly start: number;
  readonly length: number;
}

/**
 * Where a message that an e-mail quotes stands in a PLAIN body (ADR-0167 §1): the whole of it, where its own words start, how many `>` its lines carry, and its
 * author and date as the e-mail wrote them, `null` when it does not say. Offsets only: who and when are read from the body, never stored apart.
 */
export interface QuotedMessageSpan extends TextSpan {
  readonly textStart: number;
  readonly depth: number;
  readonly author: TextSpan | null;
  readonly date: TextSpan | null;
}

/** A PLAIN body with the offsets measured on it: the quote, the signature, the markers the intake registered and, when given, its link and table marks and the messages it quotes. */
export interface PlainBodyLayout<M extends ImageMarker, L extends LinkSpan = LinkSpan, T extends TableSpan = TableSpan> {
  readonly body: string;
  readonly quoteStart: number | null;
  readonly signatureStart: number | null;
  readonly markers: readonly M[];
  readonly links?: readonly L[];
  readonly tables?: readonly T[];
  readonly quoted?: readonly QuotedMessageSpan[];
}

const LINE_PREFIX = /^[\s>]*$/;

const MARKER_OPENING = '[image: ';

/** Where the marker opening at `start` closes, read from the text alone: at the bracket that balances it on its line, else at the first closing one; `undefined` when none opens there or none closes it. */
function markerEndAt(body: string, start: number): number | undefined {
  if (!body.startsWith(MARKER_OPENING, start)) return undefined;
  const newline = body.indexOf('\n', start);
  const lineEnd = newline < 0 ? body.length : newline;
  let depth = 0;
  let firstClosing: number | undefined;
  for (let at = start + MARKER_OPENING.length; at < lineEnd; at += 1) {
    if (body[at] === '[') depth += 1;
    else if (body[at] === ']') {
      if (depth === 0) return at + 1;
      firstClosing ??= at + 1;
      depth -= 1;
    }
  }
  return firstClosing;
}

/**
 * The marker registered at those offsets: the exact slice the intake measured, so X may hold a closing bracket; failing that, the marker that opens at the registered
 * start, because a wrong stored length must not keep a file's name in the body (decision D1). `undefined` when the start opens no marker: the offsets say nothing of where a name is.
 */
function markerSpanOf(body: string, marker: ImageMarker): { start: number; end: number; label: string } | undefined {
  const exact = /^\[image: ([^\n]*)\]$/.exec(body.slice(marker.start, marker.start + marker.length))?.[1];
  if (exact !== undefined) return { start: marker.start, end: marker.start + marker.length, label: exact };
  const end = markerEndAt(body, marker.start);
  return end === undefined ? undefined : { start: marker.start, end, label: body.slice(marker.start + MARKER_OPENING.length, end - 1) };
}

/** The X of the marker registered at those offsets (`markerSpanOf`); `undefined` when they do not point at a marker. */
export function imageMarkerLabelOf(body: string, marker: ImageMarker): string | undefined {
  return markerSpanOf(body, marker)?.label;
}

/** Where `[image: X]` is written in `body`, for each X of `labels`: only what reads as one of them, so a remote image's marker is never found by its shape. */
function labelSpansOf(body: string, labels: ReadonlySet<string>): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  for (const label of labels) {
    if (label.includes('\n')) continue;
    const text = `[image: ${label}]`;
    for (let start = body.indexOf(text); start >= 0; start = body.indexOf(text, start + 1)) spans.push({ start, end: start + text.length });
  }
  return spans;
}

/** What removing the marker at `[start, end)` removes: its whole line when nothing but blanks or a quote's marks stand beside it, else the marker and one space before it. */
function markerCutOf(text: string, start: number, end: number): { start: number; end: number } {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', end);
  const lineEnd = newline < 0 ? text.length : newline;
  if (LINE_PREFIX.test(text.slice(lineStart, start)) && text.slice(end, lineEnd).trim() === '') return newline < 0 ? { start: Math.max(lineStart - 1, 0), end: lineEnd } : { start: lineStart, end: lineEnd + 1 };
  return { start: text[start - 1] === ' ' ? start - 1 : start, end };
}

/**
 * ADR-0072 §8 (decision D1), ADR-0073 §1: a PLAIN body without the markers `gone` selects, whose files expired, and every other marker that reads with their
 * labels or with one of `names`, unless it is registered to a file that stays: a repeat the intake could not register, a quote of an earlier message. The X of a
 * marker can be the file's name. The offsets follow the text: a signature left with nothing is none, and a link mark (ADR-0108 §4) or a table mark (ADR-0137 §5) a cut reaches goes. A registered start that opens a marker has it cut even with a
 * wrong stored length; one that opens none is dropped and its text stays. Any other marker stays, because its text may say something (ADR-0073 §1).
 */
export function withoutImageMarkers<M extends ImageMarker, L extends LinkSpan = LinkSpan, T extends TableSpan = TableSpan>(layout: PlainBodyLayout<M, L, T>, gone: (marker: M) => boolean, names: ReadonlySet<string> = new Set()): PlainBodyLayout<M, L, T> {
  const leaving = layout.markers.filter(gone);
  const staying = layout.markers.filter((marker) => !gone(marker));
  const labels = new Set(names);
  const registered: Array<{ start: number; end: number }> = [];
  for (const marker of leaving) {
    const span = markerSpanOf(layout.body, marker);
    if (span === undefined) continue;
    labels.add(span.label);
    registered.push({ start: span.start, end: span.end });
  }
  const isStaying = ({ start, end }: { start: number; end: number }): boolean => staying.some((marker) => start < marker.start + marker.length && marker.start < end);
  // In body order, the longest first where two start together; one overlapping a cut already taken is part of it.
  const cuts = [...registered, ...labelSpansOf(layout.body, labels)]
    .filter((span) => !isStaying(span))
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .reduce<Array<{ start: number; end: number }>>((taken, span) => (span.start < (taken.at(-1)?.end ?? 0) ? taken : [...taken, span]), []);
  if (leaving.length === 0 && cuts.length === 0) return layout;
  let { body, quoteStart, signatureStart } = layout;
  let markers = [...staying];
  let links = layout.links === undefined ? undefined : [...layout.links];
  let tables = layout.tables === undefined ? undefined : [...layout.tables];
  let quoted = layout.quoted === undefined ? undefined : [...layout.quoted];
  // From the last: a cut moves nothing before it, so the offsets of the next one still hold.
  for (const { start, end } of cuts.reverse()) {
    const cut = markerCutOf(body, start, end);
    const moved = (offset: number): number => (offset >= cut.end ? offset - (cut.end - cut.start) : Math.min(offset, cut.start));
    body = body.slice(0, cut.start) + body.slice(cut.end);
    quoteStart = quoteStart === null ? null : moved(quoteStart);
    signatureStart = signatureStart === null ? null : moved(signatureStart);
    markers = markers.map((marker) => ({ ...marker, start: moved(marker.start) }));
    // ADR-0108 §4: a link whose text or hidden address the cut reaches goes, so the panel never hides or links what is not the link any more.
    links = links?.filter((link) => !(link.start < cut.end && cut.start < link.hiddenStart + link.hiddenLength)).map((link) => ({ ...link, start: moved(link.start), hiddenStart: moved(link.hiddenStart) }));
    // ADR-0137 §5: a table the cut reaches goes, because its columns would no longer line up; the ones before and after it keep their place.
    tables = tables?.filter((table) => !(table.start < cut.end && cut.start < table.start + table.length)).map((table) => ({ ...table, start: moved(table.start) }));
    // ADR-0167 §1: the messages the body quotes still cover it to its end; a name or a date the cut reaches is not said any more.
    const movedSpan = (span: TextSpan | null): TextSpan | null => (span === null || (span.start < cut.end && cut.start < span.start + span.length) ? null : { ...span, start: moved(span.start) });
    quoted = quoted?.map((message) => ({ ...message, start: moved(message.start), length: moved(message.start + message.length) - moved(message.start), textStart: moved(message.textStart), author: movedSpan(message.author), date: movedSpan(message.date) }));
  }
  const ownEnd = quoteStart ?? body.length;
  if (signatureStart !== null && (signatureStart >= ownEnd || body.slice(signatureStart, ownEnd).trim() === '')) signatureStart = null;
  return { body, quoteStart, signatureStart, markers, ...(links === undefined ? {} : { links }), ...(tables === undefined ? {} : { tables }), ...(quoted === undefined ? {} : { quoted }) };
}

/**
 * A piece of a body written as literal text with images (ADR-0105 §4): text as it was written, an image of the owner's files where it stood, or a link with its
 * text as it was written and its `http`/`https` address (ADR-0108 §5).
 */
export type LiteralBodyPart =
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'image'; readonly attachmentId: string; readonly alt: string }
  | { readonly type: 'link'; readonly value: string; readonly href: string };

const HORIZONTAL_SPACE_START = /^[^\S\n]+/;
const HORIZONTAL_SPACE_END = /[^\S\n]+$/;

/**
 * ADR-0105 §4: markdown that reads back as the literal text of `parts`, each image where it stood and each link a link of the subset (ADR-0108 §5). The text is escaped as `escapeMarkdownText` escapes it
 * (ADR-0096 §3), so a `*`, a `#` or a `1.` the writer typed is never formatting; a line is a line and an empty line ends a paragraph. Where two texts meet (an
 * image between them left out), the gap closes to one space, and to none at the start of a line. A line of blanks is empty, and runs of empty lines, or the
 * ones at either end, go. The result is not checked: the caller checks it as any body being written (`checkMarkdownBody`) and measures it.
 */
export function literalMarkdownOf(parts: readonly LiteralBodyPart[]): string {
  let line: MarkdownInline[] = [];
  const lines: MarkdownInline[][] = [line];
  let afterText = false;
  for (const part of parts) {
    if (part.type === 'image') {
      line.push({ type: 'image', attachmentId: part.attachmentId, alt: part.alt });
      afterText = false;
      continue;
    }
    if (part.type === 'link') {
      line.push({ type: 'link', href: part.href, children: [{ type: 'text', value: part.value }] });
      afterText = false;
      continue;
    }
    part.value
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .forEach((segment, index) => {
        if (index > 0) {
          line = [];
          lines.push(line);
        }
        const last = line.at(-1);
        if (index === 0 && afterText && last?.type === 'text') {
          line[line.length - 1] = { type: 'text', value: last.value + (HORIZONTAL_SPACE_END.test(last.value) || last.value.trim() === '' ? segment.replace(HORIZONTAL_SPACE_START, '') : segment) };
        } else {
          const value = index === 0 && afterText && line.length === 0 ? segment.replace(HORIZONTAL_SPACE_START, '') : segment;
          if (value !== '') line.push({ type: 'text', value });
        }
      });
    afterText = true;
  }
  const blocks: MarkdownBlock[] = [];
  let paragraph: MarkdownInline[] = [];
  for (const nodes of lines.map(withoutTrailingSpace)) {
    if (nodes.length > 0) paragraph = paragraph.length === 0 ? nodes : [...paragraph, { type: 'break' }, ...nodes];
    else if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', children: paragraph });
      paragraph = [];
    }
  }
  if (paragraph.length > 0) blocks.push({ type: 'paragraph', children: paragraph });
  return toMessageMarkdown({ blocks });
}

/** A line without the blanks at its end: one of blanks only is empty. */
function withoutTrailingSpace(nodes: readonly MarkdownInline[]): MarkdownInline[] {
  const last = nodes.at(-1);
  if (last?.type !== 'text') return [...nodes];
  const value = last.value.replace(HORIZONTAL_SPACE_END, '');
  const rest = nodes.slice(0, -1);
  return value === '' ? rest : [...rest, { type: 'text', value }];
}
