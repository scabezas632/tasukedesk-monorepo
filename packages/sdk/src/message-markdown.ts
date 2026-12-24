// Generated from packages/contracts/src/message-markdown.ts by `pnpm turbo run generate`. Do not edit: change the source.
/**
 * The closed markdown subset of what an agent or an administrator writes (ADR-0087 §2): replies, internal notes, the product signature and quick replies.
 * One parser for every reader: the API validates a body with it and derives the plain text, the search form and the email HTML; the panel renders its
 * document as safe nodes. Anything outside the subset is refused with a reason, never ignored, and HTML is never interpreted: the email HTML is written
 * here, from the document, with every text escaped.
 *
 * The dialect differs from CommonMark on purpose in three places: a single line break inside a paragraph is a line break (as in the plain text of
 * before), `++…++` is underline, and `_` is always literal text.
 *
 * `@tasuke/sdk` carries a copy of this file (`src/message-markdown.ts`), because the SDK has no runtime workspace dependency: `pnpm turbo run generate`
 * writes it from here, and `generate:check` fails when it is stale. So this module imports nothing.
 */

export const MESSAGE_BODY_FORMATS = Object.freeze(['PLAIN', 'MARKDOWN'] as const);

/** Where the text of a message comes from (ADR-0087 §1): `MARKDOWN` for what an agent writes, `PLAIN` for the rest and for messages saved before. */
export type MessageBodyFormat = (typeof MESSAGE_BODY_FORMATS)[number];

/**
 * ADR-0087 §1: the limit of a MARKDOWN message body, measured on the markdown as it is stored (what takes room, and what the API checks the same way every
 * time). Above the 20,000 characters of a plain body, to absorb the marks of formatting; the panel's counter shows this same number.
 */
export const MAX_MARKDOWN_MESSAGE_BODY = 25_000;

export type MarkdownMark = 'strong' | 'emphasis' | 'underline' | 'strike';

export type MarkdownInline =
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'break' }
  | { readonly type: 'code'; readonly value: string }
  | { readonly type: MarkdownMark; readonly children: readonly MarkdownInline[] }
  | { readonly type: 'link'; readonly href: string; readonly children: readonly MarkdownInline[] }
  | { readonly type: 'image'; readonly attachmentId: string; readonly alt: string }
  | { readonly type: 'file'; readonly attachmentId: string; readonly name: string };

export interface MarkdownListItem {
  readonly children: readonly MarkdownInline[];
  /** A nested list: two levels at most. */
  readonly list: MarkdownList | null;
}

export interface MarkdownList {
  readonly type: 'list';
  readonly ordered: boolean;
  /** The number of the first item; 1 for a bullet list. */
  readonly start: number;
  readonly items: readonly MarkdownListItem[];
}

export type MarkdownBlock =
  | { readonly type: 'paragraph'; readonly children: readonly MarkdownInline[] }
  | { readonly type: 'heading'; readonly level: 1 | 2 | 3; readonly children: readonly MarkdownInline[] }
  | MarkdownList
  | { readonly type: 'quote'; readonly children: readonly MarkdownBlock[] }
  | { readonly type: 'codeBlock'; readonly language: string; readonly value: string };

export interface MarkdownDocument {
  readonly blocks: readonly MarkdownBlock[];
}

/** Why a body is outside the subset: a fixed code, never a piece of the text. */
export const MARKDOWN_REJECTIONS = Object.freeze([
  'HTML_NOT_ALLOWED',
  'HTML_ENTITY_NOT_ALLOWED',
  'TABLE_NOT_ALLOWED',
  'THEMATIC_BREAK_NOT_ALLOWED',
  'SETEXT_HEADING_NOT_ALLOWED',
  'HEADING_TOO_DEEP',
  'EMPTY_HEADING',
  'UNCLOSED_CODE_BLOCK',
  'INVALID_CODE_BLOCK',
  'QUOTE_TOO_DEEP',
  'LIST_TOO_DEEP',
  'UNSUPPORTED_LIST_MARKER',
  'UNSUPPORTED_LIST_CONTENT',
  'UNEXPECTED_INDENTATION',
  'LINK_DEFINITION_NOT_ALLOWED',
  'LINK_SCHEME_NOT_ALLOWED',
  'LINK_TEXT_REQUIRED',
  'INVALID_LINK',
  'IMAGE_SOURCE_NOT_ALLOWED',
  'IMAGE_IN_LINK',
  'IMAGE_ALT_REQUIRED',
] as const);

export type MarkdownRejection = (typeof MARKDOWN_REJECTIONS)[number];

export type MarkdownParseResult =
  | { readonly ok: true; readonly document: MarkdownDocument }
  | { readonly ok: false; readonly reason: MarkdownRejection; readonly line: number };

/** Thrown inside the parser only, and turned into its result: it never leaves this module. */
class Rejected extends Error {
  constructor(
    readonly reason: MarkdownRejection,
    readonly line: number,
  ) {
    super(reason);
  }
}

interface Line {
  readonly text: string;
  readonly number: number;
}

const ATTACHMENT_HREF = /^attachment:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const WHITESPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const ENTITY = /&(?:[A-Za-z][A-Za-z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9A-Fa-f]{1,6});/y;
const FENCE = /^(`{3,})([^`]*)$/;
const LANGUAGE = /^[A-Za-z0-9_+#.-]*$/;
const HEADING = /^(#+)(?:[ \t]+(.*?))?[ \t]*$/;
const LIST_ITEM = /^(-|(\d{1,9})\.)(?:[ \t]+(.*?))?[ \t]*$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}=+[ \t]*$/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:/;
const UNSUPPORTED_MARKER = /^(?:[*+](?:[ \t]|$)|\d{1,9}\)(?:[ \t]|$))/;

const isBlank = (text: string): boolean => text.trim() === '';
const indentationOf = (text: string): number => /^[ \t]*/.exec(text)?.[0].length ?? 0;
const isTableDelimiter = (text: string): boolean => /^[ \t]*[|:\- \t]+$/.test(text) && text.includes('|') && text.includes('-');
const isHeading = (text: string): boolean => {
  const match = HEADING.exec(text);
  return match !== null && (match[1]?.length ?? 0) <= 6;
};
const isListItem = (text: string): boolean => LIST_ITEM.test(text);
/** A line that starts a block of its own, so it ends a paragraph or an item's text. */
const startsBlock = (text: string): boolean => FENCE.test(text) || text.startsWith('>') || isHeading(text) || isListItem(text);

/** Refuses the lines whose construct is outside the subset, wherever they appear. */
const refuseConstructs = (text: string, line: number, previous: string | undefined): void => {
  if (THEMATIC_BREAK.test(text)) throw new Rejected('THEMATIC_BREAK_NOT_ALLOWED', line);
  if (previous !== undefined && SETEXT_UNDERLINE.test(text)) throw new Rejected('SETEXT_HEADING_NOT_ALLOWED', line);
  if (isTableDelimiter(text)) throw new Rejected('TABLE_NOT_ALLOWED', line);
  if (LINK_DEFINITION.test(text)) throw new Rejected('LINK_DEFINITION_NOT_ALLOWED', line);
  if (UNSUPPORTED_MARKER.test(text.trimStart())) throw new Rejected('UNSUPPORTED_LIST_MARKER', line);
};

/** Parses a body written in the subset. A failure names the rule and the line, never the text. */
export const parseMessageMarkdown = (source: string): MarkdownParseResult => {
  const lines = source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((text, index): Line => ({ text, number: index + 1 }));
  try {
    return { ok: true, document: { blocks: parseBlocks(lines, 0) } };
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.reason, line: error.line };
    throw error;
  }
};

/** One run of inline text of the subset (no blocks), for who reads blocks of its own: the cells of an article's table (`article-markdown`). */
export const parseInlineMarkdown = (source: string): { readonly ok: true; readonly children: readonly MarkdownInline[] } | { readonly ok: false; readonly reason: MarkdownRejection } => {
  try {
    return { ok: true, children: parseInlines(source, 1) };
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.reason };
    throw error;
  }
};

const parseBlocks = (lines: readonly Line[], quoteDepth: number): MarkdownBlock[] => {
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] as Line;
    const text = line.text;
    if (isBlank(text)) {
      index += 1;
      continue;
    }
    const fence = FENCE.exec(text);
    if (fence !== null) {
      const language = (fence[2] ?? '').trim();
      if (!LANGUAGE.test(language)) throw new Rejected('INVALID_CODE_BLOCK', line.number);
      const closing = new RegExp(`^\`{${String(fence[1]?.length ?? 3)},}[ \\t]*$`);
      const end = lines.findIndex((candidate, at) => at > index && closing.test(candidate.text));
      if (end < 0) throw new Rejected('UNCLOSED_CODE_BLOCK', line.number);
      blocks.push({ type: 'codeBlock', language, value: lines.slice(index + 1, end).map((inner) => inner.text).join('\n') });
      index = end + 1;
      continue;
    }
    if (text.startsWith('>')) {
      if (quoteDepth >= 1) throw new Rejected('QUOTE_TOO_DEEP', line.number);
      const quoted: Line[] = [];
      while (index < lines.length && (lines[index] as Line).text.startsWith('>')) {
        const inner = lines[index] as Line;
        quoted.push({ text: inner.text.replace(/^> ?/, ''), number: inner.number });
        index += 1;
      }
      blocks.push({ type: 'quote', children: parseBlocks(quoted, quoteDepth + 1) });
      continue;
    }
    refuseConstructs(text, line.number, undefined);
    const stripped = text.replace(/^[ \t]+/, '');
    if (stripped !== text && startsBlock(stripped)) throw new Rejected('UNEXPECTED_INDENTATION', line.number);
    const heading = HEADING.exec(text);
    if (heading !== null && (heading[1]?.length ?? 0) <= 6) {
      const level = heading[1]?.length ?? 1;
      if (level > 3) throw new Rejected('HEADING_TOO_DEEP', line.number);
      const content = heading[2] ?? '';
      if (content.trim() === '') throw new Rejected('EMPTY_HEADING', line.number);
      blocks.push({ type: 'heading', level: level as 1 | 2 | 3, children: parseInlines(content, line.number) });
      index += 1;
      continue;
    }
    if (isListItem(text)) {
      const parsed = parseList(lines, index, 0, 1);
      blocks.push(parsed.list);
      index = parsed.next;
      continue;
    }
    const paragraph: string[] = [stripped];
    index += 1;
    while (index < lines.length) {
      const next = lines[index] as Line;
      if (isBlank(next.text)) break;
      refuseConstructs(next.text, next.number, paragraph[paragraph.length - 1]);
      const nextStripped = next.text.replace(/^[ \t]+/, '');
      if (startsBlock(nextStripped)) {
        if (nextStripped !== next.text) throw new Rejected('UNEXPECTED_INDENTATION', next.number);
        break;
      }
      paragraph.push(nextStripped);
      index += 1;
    }
    blocks.push({ type: 'paragraph', children: parseInlines(paragraph.map((part) => part.replace(/[ \t]+$/, '')).join('\n'), line.number) });
  }
  return blocks;
};

interface ItemStart {
  readonly ordered: boolean;
  readonly number: number;
  readonly marker: string;
  readonly content: string;
}

const itemAt = (text: string, indent: number): ItemStart | undefined => {
  if (indentationOf(text) !== indent) return undefined;
  const match = LIST_ITEM.exec(text.slice(indent));
  if (match === null) return undefined;
  const marker = match[1] ?? '-';
  return { ordered: marker !== '-', number: match[2] === undefined ? 1 : Number(match[2]), marker, content: match[3] ?? '' };
};

const parseList = (lines: readonly Line[], start: number, indent: number, level: number): { list: MarkdownList; next: number } => {
  const first = itemAt((lines[start] as Line).text, indent) as ItemStart;
  const items: MarkdownListItem[] = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index] as Line;
    const item = itemAt(line.text, indent);
    if (item === undefined || item.ordered !== first.ordered) break;
    if (startsBlock(item.content)) throw new Rejected('UNSUPPORTED_LIST_CONTENT', line.number);
    refuseConstructs(item.content, line.number, undefined);
    const contentIndent = indent + item.marker.length + 1;
    const text: string[] = [item.content];
    let nested: MarkdownList | null = null;
    index += 1;
    while (index < lines.length) {
      const next = lines[index] as Line;
      if (isBlank(next.text)) {
        let ahead = index + 1;
        while (ahead < lines.length && isBlank((lines[ahead] as Line).text)) ahead += 1;
        const following = ahead < lines.length ? itemAt((lines[ahead] as Line).text, indent) : undefined;
        if (following !== undefined && following.ordered === first.ordered) index = ahead;
        else return { list: listOf(first, items, text, nested, line.number), next: index };
        break;
      }
      if (itemAt(next.text, indent) !== undefined) break;
      const deeper = itemAt(next.text, contentIndent);
      if (deeper !== undefined) {
        if (level >= 2) throw new Rejected('LIST_TOO_DEEP', next.number);
        if (nested !== null) throw new Rejected('UNSUPPORTED_LIST_CONTENT', next.number);
        const parsed = parseList(lines, index, contentIndent, level + 1);
        nested = parsed.list;
        index = parsed.next;
        continue;
      }
      const stripped = next.text.replace(/^[ \t]+/, '');
      if (stripped === next.text && startsBlock(stripped)) return { list: listOf(first, items, text, nested, line.number), next: index };
      if (startsBlock(stripped)) {
        if (isListItem(stripped)) throw new Rejected(level >= 2 && indentationOf(next.text) > indent ? 'LIST_TOO_DEEP' : 'UNEXPECTED_INDENTATION', next.number);
        throw new Rejected('UNSUPPORTED_LIST_CONTENT', next.number);
      }
      refuseConstructs(stripped, next.number, undefined);
      if (nested !== null) throw new Rejected('UNSUPPORTED_LIST_CONTENT', next.number);
      text.push(stripped);
      index += 1;
    }
    items.push({ children: parseInlines(text.map((part) => part.replace(/[ \t]+$/, '')).join('\n'), line.number), list: nested });
  }
  return { list: { type: 'list', ordered: first.ordered, start: first.number, items }, next: index };
};

const listOf = (first: ItemStart, items: MarkdownListItem[], text: readonly string[], nested: MarkdownList | null, line: number): MarkdownList => ({
  type: 'list',
  ordered: first.ordered,
  start: first.number,
  items: [...items, { children: parseInlines(text.map((part) => part.replace(/[ \t]+$/, '')).join('\n'), line), list: nested }],
});

type DelimiterChar = '*' | '~' | '+';

type Piece =
  | { readonly kind: 'node'; readonly node: MarkdownInline }
  | { readonly kind: 'delimiter'; readonly char: DelimiterChar; count: number; readonly length: number; readonly canOpen: boolean; readonly canClose: boolean }
  | { readonly kind: 'bracket'; readonly image: boolean; active: boolean };

const flanking = (previous: string | undefined, next: string | undefined): { canOpen: boolean; canClose: boolean } => {
  const isSpace = (char: string | undefined): boolean => char === undefined || WHITESPACE.test(char);
  const isPunctuation = (char: string | undefined): boolean => char !== undefined && PUNCTUATION.test(char);
  const left = !isSpace(next) && (!isPunctuation(next) || isSpace(previous) || isPunctuation(previous));
  const right = !isSpace(previous) && (!isPunctuation(previous) || isSpace(next) || isPunctuation(next));
  return { canOpen: left, canClose: right };
};

const parseInlines = (source: string, line: number): MarkdownInline[] => {
  const pieces: Piece[] = [];
  const brackets: number[] = [];
  let text = '';
  const flush = (): void => {
    if (text !== '') pieces.push({ kind: 'node', node: { type: 'text', value: text } });
    text = '';
  };
  let index = 0;
  while (index < source.length) {
    const char = source[index] as string;
    const next = source[index + 1];
    if (char === '\\' && next !== undefined && ASCII_PUNCTUATION.test(next)) {
      text += next;
      index += 2;
      continue;
    }
    if (char === '\n') {
      flush();
      pieces.push({ kind: 'node', node: { type: 'break' } });
      index += 1;
      continue;
    }
    if (char === '`') {
      const run = runLength(source, index, '`');
      const close = closingBackticks(source, index + run, run);
      if (close < 0) {
        text += '`'.repeat(run);
        index += run;
        continue;
      }
      flush();
      let value = source.slice(index + run, close).replace(/\n/g, ' ');
      if (value.length >= 2 && value.startsWith(' ') && value.endsWith(' ') && value.trim() !== '') value = value.slice(1, -1);
      pieces.push({ kind: 'node', node: { type: 'code', value } });
      index = close + run;
      continue;
    }
    if (char === '<' && next !== undefined && /[A-Za-z/!?]/.test(next)) throw new Rejected('HTML_NOT_ALLOWED', line);
    if (char === '&') {
      ENTITY.lastIndex = index;
      if (ENTITY.test(source)) throw new Rejected('HTML_ENTITY_NOT_ALLOWED', line);
    }
    if (char === '*' || char === '~' || char === '+') {
      const run = runLength(source, index, char);
      if (char !== '*' && run !== 2) {
        text += char.repeat(run);
        index += run;
        continue;
      }
      flush();
      pieces.push({ kind: 'delimiter', char, count: run, length: run, ...flanking(source[index - 1], source[index + run]) });
      index += run;
      continue;
    }
    if ((char === '!' && next === '[') || char === '[') {
      flush();
      brackets.push(pieces.length);
      pieces.push({ kind: 'bracket', image: char === '!', active: true });
      index += char === '!' ? 2 : 1;
      continue;
    }
    if (char === ']') {
      const at = brackets.pop();
      const opener = at === undefined ? undefined : pieces[at];
      const close = next === '(' ? source.indexOf(')', index + 2) : -1;
      if (at === undefined || opener?.kind !== 'bracket' || !opener.active || close < 0) {
        if (at !== undefined) pieces[at] = literalBracket(opener);
        text += ']';
        index += 1;
        continue;
      }
      const destination = source.slice(index + 2, close);
      if (destination === '' || WHITESPACE.test(destination)) throw new Rejected('INVALID_LINK', line);
      flush();
      const inner = pieces.splice(at + 1);
      pieces.splice(at, 1);
      processEmphasis(inner);
      const children = inlinesOf(inner);
      pieces.push({ kind: 'node', node: linkOf(opener.image, destination, children, line) });
      if (!opener.image) {
        for (const position of brackets) {
          const earlier = pieces[position];
          if (earlier?.kind === 'bracket' && !earlier.image) earlier.active = false;
        }
      }
      index = close + 1;
      continue;
    }
    text += char;
    index += 1;
  }
  flush();
  for (const at of brackets) pieces[at] = literalBracket(pieces[at]);
  processEmphasis(pieces);
  return inlinesOf(pieces);
};

const literalBracket = (piece: Piece | undefined): Piece => ({
  kind: 'node',
  node: { type: 'text', value: piece?.kind === 'bracket' && piece.image ? '![' : '[' },
});

const runLength = (source: string, from: number, char: string): number => {
  let end = from;
  while (source[end] === char) end += 1;
  return end - from;
};

const closingBackticks = (source: string, from: number, length: number): number => {
  let at = source.indexOf('`', from);
  while (at >= 0) {
    const run = runLength(source, at, '`');
    if (run === length) return at;
    at = source.indexOf('`', at + run);
  }
  return -1;
};

const linkOf = (image: boolean, destination: string, children: readonly MarkdownInline[], line: number): MarkdownInline => {
  const attachment = ATTACHMENT_HREF.exec(destination);
  if (image) {
    if (attachment === null) throw new Rejected('IMAGE_SOURCE_NOT_ALLOWED', line);
    return { type: 'image', attachmentId: (attachment[1] ?? '').toLowerCase(), alt: plainOfInlines(children, { linkAddresses: false }) };
  }
  if (containsImage(children)) throw new Rejected('IMAGE_IN_LINK', line);
  const label = plainOfInlines(children, { linkAddresses: false });
  if (label.trim() === '') throw new Rejected('LINK_TEXT_REQUIRED', line);
  if (attachment !== null) return { type: 'file', attachmentId: (attachment[1] ?? '').toLowerCase(), name: label };
  if (!isAllowedHref(destination)) throw new Rejected('LINK_SCHEME_NOT_ALLOWED', line);
  return { type: 'link', href: destination, children };
};

/** ADR-0087 §2: the one rule of where a link may go: `https` with a host, or `mailto`, and no whitespace anywhere. The parser, the panel and the widget ask here. */
export const isAllowedHref = (href: string): boolean => {
  if (/\s/.test(href)) return false;
  if (/^mailto:[^<>"]+$/i.test(href)) return true;
  if (!/^https:\/\//i.test(href)) return false;
  try {
    return new URL(href).hostname !== '';
  } catch {
    return false;
  }
};

const containsImage = (nodes: readonly MarkdownInline[]): boolean =>
  nodes.some((node) => node.type === 'image' || ('children' in node && containsImage(node.children)));

const markOf = (char: DelimiterChar, use: number): MarkdownMark => {
  if (char === '~') return 'strike';
  if (char === '+') return 'underline';
  return use === 2 ? 'strong' : 'emphasis';
};

const breaksRuleOfThree = (opener: Extract<Piece, { kind: 'delimiter' }>, closer: Extract<Piece, { kind: 'delimiter' }>): boolean =>
  opener.char === '*' && (opener.canClose || closer.canOpen) && (opener.length + closer.length) % 3 === 0 && !(opener.length % 3 === 0 && closer.length % 3 === 0);

/**
 * The delimiter algorithm of CommonMark over the pieces of one run of inline text, rule of three included: when either run can both open and close, the two
 * runs match only if their lengths do not add up to a multiple of three (unless both are), so `**a*b***` reads as bold around `a` and an italic `b`.
 */
const processEmphasis = (pieces: Piece[]): void => {
  let closerAt = 0;
  while (closerAt < pieces.length) {
    const closer = pieces[closerAt] as Piece;
    if (closer.kind !== 'delimiter' || !closer.canClose || closer.count === 0) {
      closerAt += 1;
      continue;
    }
    let openerAt = closerAt - 1;
    while (openerAt >= 0) {
      const candidate = pieces[openerAt] as Piece;
      if (candidate.kind === 'delimiter' && candidate.char === closer.char && candidate.canOpen && candidate.count > 0 && !breaksRuleOfThree(candidate, closer)) break;
      openerAt -= 1;
    }
    if (openerAt < 0) {
      closerAt += 1;
      continue;
    }
    const opener = pieces[openerAt] as Extract<Piece, { kind: 'delimiter' }>;
    const use = closer.char !== '*' ? 2 : opener.count >= 3 && closer.count >= 3 ? 1 : opener.count >= 2 && closer.count >= 2 ? 2 : 1;
    const inner = pieces.splice(openerAt + 1, closerAt - openerAt - 1);
    pieces.splice(openerAt + 1, 0, { kind: 'node', node: { type: markOf(closer.char, use), children: inlinesOf(inner) } });
    opener.count -= use;
    closer.count -= use;
    closerAt = openerAt + 2;
    if (opener.count === 0) {
      pieces.splice(openerAt, 1);
      closerAt -= 1;
    }
    if (closer.count === 0) pieces.splice(closerAt, 1);
  }
};

/** The inline nodes of processed pieces: what is left of delimiters and brackets is text, and adjacent texts are one. */
const inlinesOf = (pieces: readonly Piece[]): MarkdownInline[] => {
  const nodes: MarkdownInline[] = [];
  for (const piece of pieces) {
    const node: MarkdownInline =
      piece.kind === 'node' ? piece.node : piece.kind === 'delimiter' ? { type: 'text', value: piece.char.repeat(piece.count) } : { type: 'text', value: piece.image ? '![' : '[' };
    const last = nodes[nodes.length - 1];
    if (node.type === 'text' && node.value === '') continue;
    if (node.type === 'text' && last?.type === 'text') nodes[nodes.length - 1] = { type: 'text', value: last.value + node.value };
    else nodes.push(node);
  }
  return nodes;
};

/** How `mapMarkdownDocument` rewrites a document: each one left out keeps what it would have rewritten. */
export interface MarkdownMapper {
  /** Rewrites a leaf, or a link once its children were rewritten. A mark is never passed: it only holds its children. */
  readonly inline?: (node: MarkdownInline) => MarkdownInline;
  readonly codeBlock?: (value: string) => string;
}

/** The same document with each run of inlines (of a paragraph, a heading or a list item) rewritten by `inlines`, and the text of its code blocks by `codeBlock`. */
const rewriteMarkdownDocument = (document: MarkdownDocument, inlines: (nodes: readonly MarkdownInline[]) => MarkdownInline[], codeBlock?: (value: string) => string): MarkdownDocument => {
  const list = (value: MarkdownList): MarkdownList => ({
    ...value,
    items: value.items.map((item) => ({ children: inlines(item.children), list: item.list === null ? null : list(item.list) })),
  });
  const blocks = (values: readonly MarkdownBlock[]): MarkdownBlock[] =>
    values.map((block): MarkdownBlock => {
      switch (block.type) {
        case 'paragraph':
        case 'heading':
          return { ...block, children: inlines(block.children) };
        case 'list':
          return list(block);
        case 'quote':
          return { type: 'quote', children: blocks(block.children) };
        case 'codeBlock':
          return codeBlock === undefined ? block : { ...block, value: codeBlock(block.value) };
      }
    });
  return { blocks: blocks(document.blocks) };
};

/** The same document with its inline leaves, its links and the text of its code blocks rewritten, in reading order. */
export const mapMarkdownDocument = (document: MarkdownDocument, mapper: MarkdownMapper): MarkdownDocument => {
  const inline = mapper.inline ?? ((node: MarkdownInline): MarkdownInline => node);
  const inlines = (nodes: readonly MarkdownInline[]): MarkdownInline[] =>
    nodes.map((node): MarkdownInline => {
      if (node.type === 'link') return inline({ ...node, children: inlines(node.children) });
      if ('children' in node) return { type: node.type, children: inlines(node.children) };
      return inline(node);
    });
  return rewriteMarkdownDocument(document, inlines, mapper.codeBlock);
};

/** The panel's page every link of a ticket to another site goes through (ADR-0108 §1), `/redirect?url=<address>`. */
const PANEL_REDIRECT_PATH = '/redirect';
/** A web address in a text, up to a space, a control, a quote or an angle bracket: the candidates for a redirect of the panel. */
const WEB_ADDRESS_IN_TEXT = /https?:\/\/[^\s<>"\p{Cc}]+/giu;
const SPACE_OR_CONTROL = /[\s\p{Cc}]/u;

/** The origin of an http or https address with a host, as a browser writes it (lower case, no trailing slash); `undefined` for anything else. */
const webOriginOf = (address: string): string | undefined => {
  try {
    const url = new URL(address);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.host !== '' ? url.origin : undefined;
  } catch {
    return undefined;
  }
};

/**
 * ADR-0108 §8: the address that `address` leads to when it is the panel's redirect page (`<panel origin>/redirect?url=<address>`, nothing more), unwrapped down to the
 * last one; `undefined` when it is not one. Only a web address (http or https, no space) counts as what it leads to, as the redirect page itself reads it.
 */
const panelRedirectTargetOf = (address: string, panelOrigin: string): string | undefined => {
  let target: string | undefined;
  let current = address;
  for (;;) {
    let url: URL;
    try {
      url = new URL(current);
    } catch {
      return target;
    }
    const keys = [...url.searchParams.keys()];
    const next = url.searchParams.get('url') ?? '';
    const isRedirect = url.origin === panelOrigin && url.pathname === PANEL_REDIRECT_PATH && url.hash === '' && keys.length === 1 && keys[0] === 'url';
    if (!isRedirect || webOriginOf(next) === undefined || SPACE_OR_CONTROL.test(next)) return target;
    target = next;
    current = next;
  }
};

const textWithoutRedirectsOf = (text: string, panelOrigin: string): string =>
  text.replace(WEB_ADDRESS_IN_TEXT, (address) => panelRedirectTargetOf(address, panelOrigin) ?? address);

/**
 * ADR-0108 §8: the text with every address of the panel's redirect page (`panelOrigin`) replaced by the address it leads to; the rest stays as it is. For what reaches
 * the customer as plain text: the redirect page needs an agent's session, so the customer cannot open it.
 */
export const textWithoutPanelRedirects = (text: string, panelOrigin: string): string => {
  const origin = webOriginOf(panelOrigin);
  return origin === undefined ? text : textWithoutRedirectsOf(text, origin);
};

/**
 * ADR-0108 §8: the document without the panel's redirect page (`panelOrigin`), which an agent brings along when they copy a message shown in the panel: a link to it
 * points at the address it leads to, and the address written as words becomes that address too. A link whose address may not be linked (ADR-0087 §2: `http`) keeps
 * its words without the link. Code stays as it is: it is literal.
 */
export const withoutPanelRedirects = (document: MarkdownDocument, panelOrigin: string): MarkdownDocument => {
  const origin = webOriginOf(panelOrigin);
  if (origin === undefined) return document;
  const inlines = (nodes: readonly MarkdownInline[]): MarkdownInline[] =>
    nodes.flatMap((node): MarkdownInline[] => {
      if (node.type === 'text') return [{ type: 'text', value: textWithoutRedirectsOf(node.value, origin) }];
      if (node.type === 'link') {
        const children = inlines(node.children);
        const href = panelRedirectTargetOf(node.href, origin) ?? node.href;
        return isAllowedHref(href) ? [{ type: 'link', href, children }] : children;
      }
      if ('children' in node) return [{ type: node.type, children: inlines(node.children) }];
      return [node];
    });
  return rewriteMarkdownDocument(document, inlines);
};

/** Reads what `mapMarkdownDocument` would rewrite, in the same order, and changes nothing. */
export const visitMarkdownDocument = (document: MarkdownDocument, visitor: { readonly inline?: (node: MarkdownInline) => void; readonly codeBlock?: (value: string) => void }): void => {
  mapMarkdownDocument(document, {
    inline: (node) => {
      visitor.inline?.(node);
      return node;
    },
    codeBlock: (value) => {
      visitor.codeBlock?.(value);
      return value;
    },
  });
};

/**
 * What a body may not be written with although it reads (ADR-0087 §8): an inline image without alternative text. Not a rule of the parser, because the parser
 * also reads stored bodies, and one saved before this rule must keep showing; every path that writes a body asks here after parsing.
 */
export const writeRejectionOf = (document: MarkdownDocument): MarkdownRejection | undefined => {
  let rejection: MarkdownRejection | undefined;
  visitMarkdownDocument(document, {
    inline: (node) => {
      if (node.type === 'image' && node.alt.trim() === '') rejection = 'IMAGE_ALT_REQUIRED';
    },
  });
  return rejection;
};

/** The images and the files a document references, each once, in the order they appear. */
export const attachmentReferencesOf = (document: MarkdownDocument): { images: string[]; files: string[] } => {
  const images: string[] = [];
  const files: string[] = [];
  visitMarkdownDocument(document, {
    inline: (node) => {
      if (node.type === 'image' && !images.includes(node.attachmentId)) images.push(node.attachmentId);
      if (node.type === 'file' && !files.includes(node.attachmentId)) files.push(node.attachmentId);
    },
  });
  return { images, files };
};

/** The same document with every `attachment:` reference given a new id (a quick reply's files copied into a ticket, ADR-0087 §6). */
export const mapAttachmentReferences = (document: MarkdownDocument, map: (attachmentId: string) => string): MarkdownDocument =>
  mapMarkdownDocument(document, { inline: (node) => (node.type === 'image' || node.type === 'file' ? { ...node, attachmentId: map(node.attachmentId) } : node) });

export interface PlainTextOptions {
  /** How an inline image reads; `[image: <alt>]` by default (the email's own label goes here). */
  readonly image?: (alt: string) => string;
  /** Whether a link is followed by its address (`text <https://…>`); true by default, false for the search form. */
  readonly linkAddresses?: boolean;
}

/**
 * The plain text of a document (ADR-0087 §7, §9): links as `text <address>`, headings on their own lines, no emphasis marks, images by their label and
 * files by their name. The `text/plain` part of an email, the widget's text and, with `linkAddresses: false` and the alt as the image, the search form.
 */
export const toPlainText = (document: MarkdownDocument, options: PlainTextOptions = {}): string => plainOfBlocks(document.blocks, options);

const plainOfBlocks = (blocks: readonly MarkdownBlock[], options: PlainTextOptions): string =>
  blocks
    .map((block) => {
      switch (block.type) {
        case 'paragraph':
        case 'heading':
          return plainOfInlines(block.children, options);
        case 'list':
          return plainOfList(block, options);
        case 'quote':
          return plainOfBlocks(block.children, options)
            .split('\n')
            .map((line) => (line === '' ? '>' : `> ${line}`))
            .join('\n');
        case 'codeBlock':
          return block.value;
      }
    })
    .join('\n\n');

const plainOfList = (list: MarkdownList, options: PlainTextOptions): string =>
  list.items
    .map((item, position) => {
      const marker = list.ordered ? `${String(list.start + position)}.` : '-';
      const pad = ' '.repeat(marker.length + 1);
      const text = plainOfInlines(item.children, options).split('\n').join(`\n${pad}`);
      const nested = item.list === null ? '' : `\n${indented(plainOfList(item.list, options), pad)}`;
      return `${marker}${text === '' ? '' : ` ${text}`}${nested}`;
    })
    .join('\n');

const indented = (text: string, pad: string): string =>
  text
    .split('\n')
    .map((line) => (line === '' ? line : pad + line))
    .join('\n');

const plainOfInlines = (nodes: readonly MarkdownInline[], options: PlainTextOptions): string =>
  nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.value;
        case 'break':
          return '\n';
        case 'image':
          return options.image === undefined ? `[image: ${node.alt}]` : options.image(node.alt);
        case 'file':
          return node.name;
        case 'link': {
          const label = plainOfInlines(node.children, options);
          if (options.linkAddresses === false) return label;
          const address = node.href.replace(/^mailto:/i, '');
          return label === address || label === node.href ? label : `${label} <${address}>`;
        }
        default:
          return plainOfInlines(node.children, options);
      }
    })
    .join('');

/** The plain text of inline nodes, as `toPlainText` writes them. */
export const inlinePlainText = (nodes: readonly MarkdownInline[], options: PlainTextOptions = {}): string => plainOfInlines(nodes, options);

export interface EmailHtmlOptions {
  /** The `src` of an inline image (a `cid:` URL of its MIME part), or undefined when it does not go with the email: then its label is written. */
  readonly imageSource: (attachmentId: string) => string | undefined;
  /** How an image without a source reads; `[image: <alt>]` by default. */
  readonly imageLabel?: (alt: string) => string;
}

const STYLE = {
  paragraph: 'margin:0 0 1em 0',
  heading: 'margin:1em 0 0.5em 0',
  list: 'margin:0 0 1em 0;padding-left:1.5em',
  nestedList: 'margin:0;padding-left:1.5em',
  item: 'margin:0',
  quote: 'margin:0 0 1em 0;padding-left:0.75em;border-left:3px solid #cccccc;color:#555555',
  code: 'font-family:monospace;background-color:#f2f2f2;padding:0 0.2em',
  codeBlock: 'margin:0 0 1em 0;font-family:monospace;background-color:#f2f2f2;padding:0.5em;white-space:pre-wrap',
  image: 'max-width:100%;height:auto',
} as const;

/**
 * The HTML of a document for the `text/html` part of an email (ADR-0087 §7): written here from the document, never from the source, with inline styles,
 * no scripts and no remote resources; every text and attribute is escaped and links are only `https` or `mailto` (the parser refused the rest).
 */
export const toEmailHtml = (document: MarkdownDocument, options: EmailHtmlOptions): string => htmlOfBlocks(document.blocks, options);

/** Text safe as HTML content or as a quoted attribute value. */
export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const htmlOfBlocks = (blocks: readonly MarkdownBlock[], options: EmailHtmlOptions): string =>
  blocks
    .map((block) => {
      switch (block.type) {
        case 'paragraph':
          return `<p style="${STYLE.paragraph}">${htmlOfInlines(block.children, options)}</p>`;
        case 'heading': {
          const tag = `h${String(block.level + 1)}`;
          return `<${tag} style="${STYLE.heading}">${htmlOfInlines(block.children, options)}</${tag}>`;
        }
        case 'list':
          return htmlOfList(block, options, STYLE.list);
        case 'quote':
          return `<blockquote style="${STYLE.quote}">${htmlOfBlocks(block.children, options)}</blockquote>`;
        case 'codeBlock':
          return `<pre style="${STYLE.codeBlock}">${escapeHtml(block.value)}</pre>`;
      }
    })
    .join('');

const htmlOfList = (list: MarkdownList, options: EmailHtmlOptions, style: string): string => {
  const tag = list.ordered ? 'ol' : 'ul';
  const start = list.ordered && list.start !== 1 ? ` start="${String(list.start)}"` : '';
  const items = list.items
    .map((item) => `<li style="${STYLE.item}">${htmlOfInlines(item.children, options)}${item.list === null ? '' : htmlOfList(item.list, options, STYLE.nestedList)}</li>`)
    .join('');
  return `<${tag}${start} style="${style}">${items}</${tag}>`;
};

const HTML_MARKS: Record<MarkdownMark, string> = { strong: 'strong', emphasis: 'em', underline: 'u', strike: 's' };

const htmlOfInlines = (nodes: readonly MarkdownInline[], options: EmailHtmlOptions): string =>
  nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return escapeHtml(node.value);
        case 'break':
          return '<br>';
        case 'code':
          return `<code style="${STYLE.code}">${escapeHtml(node.value)}</code>`;
        case 'link':
          return `<a href="${escapeHtml(node.href)}">${htmlOfInlines(node.children, options)}</a>`;
        case 'image': {
          const source = options.imageSource(node.attachmentId);
          if (source === undefined) return escapeHtml(options.imageLabel === undefined ? `[image: ${node.alt}]` : options.imageLabel(node.alt));
          return `<img src="${escapeHtml(source)}" alt="${escapeHtml(node.alt)}" style="${STYLE.image}">`;
        }
        case 'file':
          return escapeHtml(node.name);
        default: {
          const tag = HTML_MARKS[node.type];
          return `<${tag}>${htmlOfInlines(node.children, options)}</${tag}>`;
        }
      }
    })
    .join('');

/** Characters escaped wherever they are in text: the subset's marks, and what CommonMark would read as markup or HTML. */
const INLINE_SPECIAL = /[\\`*_~+[\]<>&|]/g;

const escapeInline = (text: string): string => text.replace(INLINE_SPECIAL, (char) => `\\${char}`);

/** Escapes what only means something at the start of a line: block markers and indentation, which becomes no-break spaces. */
const escapeLineStart = (line: string): string => {
  const indentation = /^[ \t]*/.exec(line)?.[0] ?? '';
  const rest = line.slice(indentation.length);
  const pad = indentation.replace(/\t/g, '    ').replace(/ /g, ' ');
  if (/^[#\-=>]/.test(rest)) return `${pad}\\${rest}`;
  const ordinal = /^(\d{1,9})([.)])/.exec(rest);
  if (ordinal !== null) return `${pad}${ordinal[1] ?? ''}\\${rest.slice((ordinal[1] ?? '').length)}`;
  return pad + rest;
};

const escapeLines = (markdown: string): string =>
  markdown
    .split('\n')
    .map((line) => escapeLineStart(line).replace(/[ \t]+$/, ''))
    .join('\n');

/**
 * Text written as markdown that reads back as the same literal text (ADR-0087 §1, §5): the migration of plain signatures and quick replies, and the
 * value of a smart field, which must never produce formatting or a link. A final `!` is escaped too: in a template, the next thing may be a link's `[`.
 */
export const escapeMarkdownText = (text: string): string => escapeLines(escapeInline(text.replace(/\r\n?/g, '\n'))).replace(/!$/, '\\!');

/** A document written in the subset; parsing what it writes gives the same document back. The panel's editor serializes with it. */
export const toMessageMarkdown = (document: MarkdownDocument): string => markdownOfBlocks(document.blocks);

const markdownOfBlocks = (blocks: readonly MarkdownBlock[]): string =>
  blocks
    .map((block) => {
      switch (block.type) {
        case 'paragraph':
          return escapeLines(markdownOfInlines(block.children));
        case 'heading': {
          const text = markdownOfInlines(block.children.map((node): MarkdownInline => (node.type === 'break' ? { type: 'text', value: ' ' } : node))).trim();
          return `${'#'.repeat(block.level)} ${text}`;
        }
        case 'list':
          return markdownOfList(block);
        case 'quote':
          return markdownOfBlocks(block.children)
            .split('\n')
            .map((line) => (line === '' ? '>' : `> ${line}`))
            .join('\n');
        case 'codeBlock': {
          const longest = Math.max(0, ...block.value.split('\n').map((line) => runLength(line, 0, '`')));
          const fence = '`'.repeat(Math.max(3, longest + 1));
          return `${fence}${block.language}\n${block.value}\n${fence}`;
        }
      }
    })
    .filter((text) => text !== '')
    .join('\n\n');

const markdownOfList = (list: MarkdownList): string =>
  list.items
    .map((item, position) => {
      const marker = list.ordered ? `${String(list.start + position)}.` : '-';
      const pad = ' '.repeat(marker.length + 1);
      const text = escapeLines(markdownOfInlines(item.children)).split('\n').join(`\n${pad}`);
      const nested = item.list === null ? '' : `\n${indented(markdownOfList(item.list), pad)}`;
      return `${marker}${text === '' ? '' : ` ${text}`}${nested}`;
    })
    .join('\n');

/** Inline text written in the subset, without what only means something at the start of a line. `parseInlineMarkdown` reads it back. */
export const toInlineMarkdown = (nodes: readonly MarkdownInline[]): string => markdownOfInlines(nodes);

const MARKS: Record<MarkdownMark, string> = { strong: '**', emphasis: '*', underline: '++', strike: '~~' };

const isWordChar = (char: string | undefined): boolean => char !== undefined && char !== '' && !WHITESPACE.test(char) && !PUNCTUATION.test(char);
const EDGE_PUNCTUATION_START = /^[\p{P}\p{S}]+/u;
const EDGE_PUNCTUATION_END = /[\p{P}\p{S}]+$/u;

/**
 * Marks that read back as written. A mark whose text starts with punctuation right after a letter, or ends with it right before one, would not open or
 * close for the parser (CommonMark's flanking), so that punctuation goes just outside the mark: `**a.**b` is written `**a**.b`. The words never change.
 */
const withReadableMarks = (nodes: readonly MarkdownInline[]): MarkdownInline[] =>
  nodes.flatMap((node, position): MarkdownInline[] => {
    if (node.type !== 'strong' && node.type !== 'emphasis' && node.type !== 'underline' && node.type !== 'strike') return [node];
    const neighbour = (at: number): string => (at < 0 || at >= nodes.length ? '' : plainOfInlines([nodes[at] as MarkdownInline], { linkAddresses: false }));
    const children = [...node.children];
    const first = children[0];
    const lead = isWordChar(neighbour(position - 1).slice(-1)) && first?.type === 'text' ? (EDGE_PUNCTUATION_START.exec(first.value)?.[0] ?? '') : '';
    if (lead !== '' && first?.type === 'text') children[0] = { type: 'text', value: first.value.slice(lead.length) };
    const last = children[children.length - 1];
    const trail = isWordChar(neighbour(position + 1).slice(0, 1)) && last?.type === 'text' ? (EDGE_PUNCTUATION_END.exec(last.value)?.[0] ?? '') : '';
    if (trail !== '' && last?.type === 'text') children[children.length - 1] = { type: 'text', value: last.value.slice(0, last.value.length - trail.length) };
    const marked: MarkdownInline = { type: node.type, children: children.filter((child) => child.type !== 'text' || child.value !== '') };
    return [...(lead === '' ? [] : [{ type: 'text' as const, value: lead }]), marked, ...(trail === '' ? [] : [{ type: 'text' as const, value: trail }])];
  });

const markdownOfInlines = (nodes: readonly MarkdownInline[]): string =>
  withReadableMarks(nodes)
    .map((node) => {
      switch (node.type) {
        case 'text':
          return escapeInline(node.value);
        case 'break':
          return '\n';
        case 'code': {
          const longest = Math.max(0, ...(node.value.match(/`+/g) ?? []).map((run) => run.length));
          const fence = '`'.repeat(longest + 1);
          const pad = node.value.startsWith('`') || node.value.endsWith('`') ? ' ' : '';
          return `${fence}${pad}${node.value}${pad}${fence}`;
        }
        case 'link':
          return `[${markdownOfInlines(node.children)}](${node.href.replace(/[()\s]/g, (char) => encodeURIComponent(char).replace('(', '%28').replace(')', '%29'))})`;
        case 'image':
          return `![${escapeInline(node.alt)}](attachment:${node.attachmentId})`;
        case 'file':
          return `[${escapeInline(node.name)}](attachment:${node.attachmentId})`;
        default: {
          const only = node.children.length === 1 ? node.children[0] : undefined;
          // `***x***` reads as strong around emphasis: write emphasis around strong that way too.
          const swapped =
            node.type === 'emphasis' && only?.type === 'strong' ? { type: 'strong' as const, children: [{ type: 'emphasis' as const, children: only.children }] } : node;
          const inner = /^(\s*)([\s\S]*?)(\s*)$/.exec(markdownOfInlines(swapped.children));
          const core = inner?.[2] ?? '';
          if (core === '') return `${inner?.[1] ?? ''}${inner?.[3] ?? ''}`;
          const mark = MARKS[swapped.type];
          return `${inner?.[1] ?? ''}${mark}${core}${mark}${inner?.[3] ?? ''}`;
        }
      }
    })
    // A text ends where the next inline begins, and only a text can end in `!`: right before the `[` of a link or a file it would read back as an image.
    .reduceRight((after, written) => `${written.endsWith('!') && after.startsWith('[') ? `${written.slice(0, -1)}\\!` : written}${after}`, '');
