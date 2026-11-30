import { isAllowedHref } from '@tasuke/contracts/message-markdown';
import { literalMarkdownOf, MAX_MARKDOWN_BODY, plainTextOf } from '../../shared/kernel/message-body.js';
import type { LiteralBodyPart } from '../../shared/kernel/message-body.js';
import { LINEAR_COPY } from './linear-copy.js';

/**
 * How much of a comment's text enters the ticket, in code points (links' texts included): far more than a comment usually holds, and short enough that the
 * body stays a markdown body (ADR-0087 §1: 25,000 characters) even when every character must be escaped.
 */
export const LINEAR_COMMENT_TEXT_MAX = 10_000;

/**
 * A link or an image of Linear's markdown: `[text](address)` or `![alt](address)`, with an optional title. Nested brackets are left as text. The text excludes
 * `[` so that each attempt stops at the next bracket: a run of brackets is read in linear time, never rescanned from each of them.
 */
const LINK = /(!?)\[([^[\]\n]*)\]\(\s*([^\s()]+)(?:\s+"[^"\n]*")?\s*\)/g;

/**
 * A host as a browser reads it, for the check below: in lower case, without the final dot of a fully-qualified name (`uploads.linear.app.` is the same server).
 * `URL` already folds IDN and percent-encoded spellings into ASCII.
 */
const normalizedHost = (hostname: string): string => hostname.toLowerCase().replace(/\.$/, '');

/**
 * A host that serves Linear's files: any subdomain of `linear.app` (`uploads.linear.app` keeps a comment's uploads, signed, behind the workspace's sign-in;
 * others serve its public assets). `linear.app` itself serves pages (an issue, a project), which are links like any other.
 */
const isLinearFileHost = (hostname: string): boolean => normalizedHost(hostname).endsWith('.linear.app');

/** Whether a link's address is a Linear file host, however its host is spelled (case, trailing dot, IDN, percent escapes: `URL` normalizes them). */
const isLinearFileHref = (href: string): boolean => {
  try {
    return isLinearFileHost(new URL(href).hostname);
  } catch {
    return false;
  }
};

/** What ends an address in every form text holds it: whitespace and the delimiters of autolinks, HTML attributes and link destinations. */
const ADDRESS_END = /([\s<>"'`\]]+)/;
/** The dots a browser's host parser (UTS #46) reads as `.`: ideographic, full-width and half-width full stops. */
const HOST_DOTS = /[\u3002\uFF0E\uFF61]/g;
/**
 * What a host parser removes (UTS #46 maps them to nothing): soft hyphen, combining grapheme joiner, Hangul fillers, Khmer inherent vowels, Mongolian free
 * variation selectors and vowel separator, zero-width characters, word joiner and invisible operators, deprecated format characters, variation selectors,
 * BOM, shorthand format controls, musical symbol formatting and the supplementary variation selectors; and markdown's escapes, which plain text drops.
 */
const IGNORED_IN_HOST: ReadonlyArray<readonly [from: number, to: number]> = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200d],
  [0x2060, 0x2064],
  [0x206a, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0100, 0xe01ef],
  [0x005c, 0x005c], // `\`
];
/** The text without those characters, by code point (a character class would hold combining marks, which a regular expression reads as joined to the one before). */
const withoutIgnored = (text: string): string =>
  Array.from(text)
    .filter((char) => {
      const code = char.codePointAt(0) as number;
      return !IGNORED_IN_HOST.some(([from, to]) => code >= from && code <= to);
    })
    .join('');
/** A run of percent-encoded bytes. */
const PERCENT_RUN = /(?:%[0-9a-f]{2})+/gi;
const LABEL_CHAR = /[a-z0-9-]/;
const LINEAR_APP = 'linear.app';

/**
 * A piece of text as a browser would read a host in it, in the host parser's order: percent-encoded bytes decoded as UTF-8 first (a run that is not UTF-8
 * stays as written), then compatibility forms folded (full-width letters), host dots and ignored marks. Reading too much as a host only scrubs more.
 */
function hostReadingOf(token: string): string {
  const decoded = token.replace(PERCENT_RUN, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
  // NFKC can fold a character into one of the ignored ones (U+FFA0 into U+1160): they are removed before and after it.
  return withoutIgnored(withoutIgnored(decoded).normalize('NFKC').replace(HOST_DOTS, '.')).toLowerCase();
}

/**
 * Whether a piece of text without delimiters names a Linear file host anywhere: a label, a dot and `linear.app`, then the end of the host (an optional final
 * dot, then anything that is not a host character). One `indexOf` pass, no regular expression that could backtrack.
 */
function namesLinearFileHost(token: string): boolean {
  const text = hostReadingOf(token);
  for (let at = text.indexOf(LINEAR_APP); at !== -1; at = text.indexOf(LINEAR_APP, at + 1)) {
    if (at < 2 || text[at - 1] !== '.' || !LABEL_CHAR.test(text[at - 2] as string)) continue;
    let end = at + LINEAR_APP.length;
    if (text[end] === '.') end += 1;
    const next = text[end];
    if (next === undefined || !/[a-z0-9.-]/.test(next)) return true;
  }
  return false;
}

/**
 * The text with every piece that names a Linear file host replaced by the file note (golden rule 7: no file, nor the address of one, comes from an integration).
 * The text is cut at whitespace and delimiters in one linear pass (a split by a character class), and each piece is checked on its own: an address in any
 * spelling (with or without a scheme, inside an autolink, a destination, a reference or an HTML attribute) goes whole, so the signed part never stays behind.
 */
const withoutLinearFiles = (text: string): string =>
  text
    .split(ADDRESS_END)
    .map((piece, index) => (index % 2 === 0 && piece !== '' && namesLinearFileHost(piece) ? LINEAR_COPY.droppedLinearFile : piece))
    .join('');

const hasLinearFile = (text: string): boolean => text.split(ADDRESS_END).some((piece, index) => index % 2 === 0 && namesLinearFileHost(piece));

/** The comment as literal pieces: text, the https links the subset takes, and a short note in place of each image or uploaded file. */
function partsOf(markdown: string): LiteralBodyPart[] {
  const parts: LiteralBodyPart[] = [];
  let from = 0;
  for (const match of markdown.matchAll(LINK)) {
    const [whole, bang = '', label = '', destination = ''] = match;
    const href = destination.replace(/^<(.*)>$/, '$1'); // CommonMark's angle-bracket destination
    if (match.index > from) parts.push({ type: 'text', value: markdown.slice(from, match.index) });
    from = match.index + whole.length;
    // Golden rule 7: no file reaches an integration, and none is brought from one; a remote image never becomes part of a message either.
    if (bang === '!') parts.push({ type: 'text', value: LINEAR_COPY.droppedImage(withoutLinearFiles(label)) });
    else if (isLinearFileHref(href)) parts.push({ type: 'text', value: LINEAR_COPY.droppedFile(withoutLinearFiles(label)) });
    else if (isAllowedHref(href) && /^https:/i.test(href) && label.trim() !== '' && !hasLinearFile(label)) parts.push({ type: 'link', value: label, href });
    else parts.push({ type: 'text', value: withoutLinearFiles(label) });
  }
  if (from < markdown.length) parts.push({ type: 'text', value: markdown.slice(from) });
  // Every form the pattern above does not read (angle brackets, other titles, references, bare addresses, HTML) stays text: scrubbed of Linear's files here.
  return parts.map((part) => (part.type === 'text' ? { type: 'text', value: withoutLinearFiles(part.value) } : part));
}

/**
 * The last guard, on what the body reads as (the allow-list stance: whatever the conversion kept, no Linear file address leaves it): a body whose text still
 * holds one is rebuilt from that text, scrubbed, as plain literal text.
 */
function scrubbed(body: string): string {
  const text = plainTextOf(body, 'MARKDOWN');
  // The body itself is checked too: a markdown escape inside a host (`uploads\\.linear\\.app`) is dropped by the host reading, whatever plain text kept.
  return hasLinearFile(text) || hasLinearFile(body) ? literalMarkdownOf([{ type: 'text', value: withoutLinearFiles(text) }]) : body;
}

/** The pieces cut to `budget` code points of text (never inside a surrogate pair); `true` when something was cut. */
function cut(parts: readonly LiteralBodyPart[], budget: number): { readonly parts: LiteralBodyPart[]; readonly truncated: boolean } {
  const kept: LiteralBodyPart[] = [];
  let left = budget;
  for (const part of parts) {
    if (part.type === 'image') continue; // never produced here
    const chars = [...part.value];
    if (chars.length <= left) {
      kept.push(part);
      left -= chars.length;
      continue;
    }
    if (left > 0) kept.push({ type: 'text', value: chars.slice(0, left).join('') });
    return { parts: kept, truncated: true };
  }
  return { parts: kept, truncated: false };
}

/**
 * ADR-0124 §3 and ADR-0087 §1, §3: the body of the message a comment written in Linear becomes, as the panel's MARKDOWN: its text read literally (Linear's
 * marks are escaped, as a reply written in Slack, ADR-0096 §3), each `https` link kept as a link of the subset (ADR-0108 §5), each image and each file uploaded
 * to Linear left out with a short note of its name (an address of a Linear file host in any other form too) (golden rule 7: no file comes from an integration), cut to `LINEAR_COMMENT_TEXT_MAX` code points with a
 * mark. A comment with nothing left says so instead of being empty. PERSONAL DATA in and out: never logged.
 */
export function messageBodyOfLinearComment(markdown: string): string {
  const parts = partsOf(markdown);
  for (let budget = LINEAR_COMMENT_TEXT_MAX; budget > 0; budget = Math.floor(budget / 2)) {
    const kept = cut(parts, budget);
    const body = literalMarkdownOf(kept.truncated ? [...kept.parts, { type: 'text', value: `… ${LINEAR_COPY.truncatedComment}` }] : kept.parts);
    if (body.length > MAX_MARKDOWN_BODY) continue;
    return body.trim() === '' ? literalMarkdownOf([{ type: 'text', value: LINEAR_COPY.emptyComment }]) : scrubbed(body);
  }
  return literalMarkdownOf([{ type: 'text', value: LINEAR_COPY.truncatedComment }]);
}
