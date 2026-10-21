import EmailReplyParser from 'email-reply-parser';
import type { InlineImageMarker, SignatureSource } from '../../application/ports/inbound-email-parser.js';

/**
 * The deterministic cleaning and signature detection of an inbound body (ADR-0073 §1, §2): pure functions over the text, no models, no network.
 * Every offset is a UTF-16 index into the text the function receives.
 */

/** Where the quote of the previous message starts (the first quoted fragment `email-reply-parser` finds), as an offset in `text`; `null` when there is none. */
export function quoteStartOf(text: string): number | null {
  const fragments = new EmailReplyParser().read(text).getFragments();
  const index = fragments.findIndex((fragment) => fragment.isQuoted());
  if (index <= 0) return null; // no quote, or nothing but a quote: nothing to fold
  const quoted = (fragments[index]?.getContent() ?? '').trimStart();
  const at = text.indexOf(quoted.slice(0, 60));
  return quoted === '' || at <= 0 ? null : at;
}

/**
 * A link written as `text <target>` (Gmail's text/plain) or `text [target]` (html-to-text, for HTML-only mail): the spaces before it and the target,
 * a URL, `mailto:`, `tel:` or (between angle brackets) a bare phone number.
 */
const LINK = /[ \t]*(?:<((?:https?:\/\/|mailto:|tel:)[^\s<>]+|\+?\d[\d ().-]{4,}\d)>|\[((?:https?:\/\/|mailto:|tel:)[^\s[\]]+)\])/gi;
const PHONE_AT_END = /\+?[\d(][\d ().-]*\d$/;
const BOUNDARY_BEFORE = /[\s(["'¿¡:;,]/;
const digitsOf = (value: string): string => value.replace(/\D/g, '');

function repeats(visible: string, target: string): 'link' | 'phone' | null {
  if (!/^(?:https?:|mailto:)/i.test(target)) {
    const digits = digitsOf(target);
    const shown = PHONE_AT_END.exec(visible)?.[0];
    return shown !== undefined && digits.length >= 6 && digitsOf(shown) === digits ? 'phone' : null;
  }
  const full = target.replace(/\/$/, '');
  const bare = full.replace(/^(?:https?:\/\/|mailto:)/i, '');
  const lower = visible.toLowerCase();
  const found = [bare, `${bare}/`, full, `${full}/`].some((candidate) => {
    if (!lower.endsWith(candidate.toLowerCase())) return false;
    const before = visible[visible.length - candidate.length - 1];
    return before === undefined || BOUNDARY_BEFORE.test(before);
  });
  return found ? 'link' : null;
}

/**
 * Rule 1 (ADR-0073 §1): `text <url>` (or `text [url]`) becomes `text` when `text` already is that URL (without scheme and trailing slash, `mailto:` alike) or the same
 * phone (same digits, `tel:` or bare). Any other visible text keeps its URL, as ADR-0048 §6 requires.
 */
export function removeRepeatedLinks(text: string): { text: string; links: number; phones: number } {
  let out = '';
  let last = 0;
  let links = 0;
  let phones = 0;
  for (const match of text.matchAll(LINK)) {
    out += text.slice(last, match.index);
    last = match.index + match[0].length;
    const target = match[1] ?? match[2] ?? '';
    const kind = repeats(out, target.replace(/^tel:/i, ''));
    if (kind === 'link') links += 1;
    else if (kind === 'phone') phones += 1;
    else out += match[0];
  }
  return { text: out + text.slice(last), links, phones };
}

const isBlank = (line: string): boolean => line.trim() === '';
const linesOf = (text: string): Array<{ text: string; start: number }> => {
  let start = 0;
  return text.split('\n').map((line) => {
    const entry = { text: line, start };
    start += line.length + 1;
    return entry;
  });
};

/** Rule 4a: the start of the HTML-marked block, at the beginning of a line of `own`; a `-- ` line above it (blank lines between) belongs to it too. */
function htmlSignatureStart(own: string, head: string | null): number | null {
  if (head === null || head === '') return null;
  for (let at = own.lastIndexOf(head); at > 0; at = own.lastIndexOf(head, at - 1)) {
    const lineStart = own.lastIndexOf('\n', at - 1) + 1;
    if (!isBlank(own.slice(lineStart, at))) continue;
    const above = own.slice(0, lineStart).replace(/\s+$/, '');
    const previousStart = above.lastIndexOf('\n') + 1;
    return /^--\s*$/.test(above.slice(previousStart)) ? previousStart : lineStart;
  }
  return null;
}

/** Rule 4b: the signature fragment of `email-reply-parser` (`--`, «Enviado desde…», «Sent from…»). */
function delimiterSignatureStart(own: string): number | null {
  const signature = new EmailReplyParser().read(own).getFragments().find((fragment) => fragment.isSignature() && !fragment.isQuoted());
  const content = (signature?.getContent() ?? '').trim();
  if (content === '') return null;
  const at = own.lastIndexOf(content.slice(0, 60));
  return at <= 0 ? null : at;
}

const SHORT_LINE = 60;
const CLOSING = /^(?:saludos(?: cordiales)?|un saludo|atte\.?|atentamente|cordialmente|(?:muchas )?gracias|(?:best |kind )?regards|best|thanks|cheers)[\s,.!]*$/iu;
/** A contact line: a phone, URL, address or `[image: …]` marker, alone or after a short label such as `Tel.` or `Web:`. */
const CONTACT_LINE = /^(?:[\p{L}.]{1,12}:?\s*)?(?:\+?[\d(][\d ().-]{5,}\d|(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S*)?|\[image: [^\]]*\])$/iu;

/**
 * Rule 4c, the closing-block heuristic. On the customer's own text (before the quote), the block is the last paragraph (the lines after the last
 * blank line) or, when the last paragraph has a closing line («Saludos», «Atte.», «Gracias», «Regards», ...), the lines after it. It is a signature
 * when ALL of these hold:
 * - some text comes before the block (a message that is only the block never folds);
 * - it has at least 2 lines and every line is at most 60 characters;
 * - at least one line is a contact line (`CONTACT_LINE`: the whole line is a phone, URL, address or `[image: …]`, maybe after a short label);
 * - and it follows a closing line (in its paragraph or as the paragraph just above), or has 2+ contact lines, or has 3+ lines.
 * A sentence that mentions a link or a phone is not a contact line, so an ordinary last paragraph does not fold. Returns the block's first line offset.
 */
export function heuristicSignatureStart(own: string): number | null {
  const lines = linesOf(own.replace(/\s+$/, ''));
  let first = lines.length;
  while (first > 0 && !isBlank(lines[first - 1]?.text ?? '')) first -= 1;
  const paragraph = lines.slice(first);
  const above = lines.slice(0, first).filter((line) => !isBlank(line.text));
  const closing = paragraph.findLastIndex((line) => CLOSING.test(line.text.trim()));
  const block = closing >= 0 ? paragraph.slice(closing + 1) : paragraph;
  const closed = closing >= 0 || CLOSING.test(above.at(-1)?.text.trim() ?? '');
  const textBefore = closing > 0 || above.length > 0;
  const contacts = block.filter((line) => CONTACT_LINE.test(line.text.trim())).length;
  const valid = textBefore && block.length >= 2 && block.every((line) => line.text.length <= SHORT_LINE) && contacts >= 1 && (closed || contacts >= 2 || block.length >= 3);
  return valid ? (block[0]?.start ?? null) : null;
}

/** Rule 4: where the signature starts in `text`, strictly before the quote; the first source that finds one wins (`html`, `delimiter`, `heuristic`). */
export function findSignature(text: string, quoteStart: number | null, htmlHead: string | null): { start: number; source: SignatureSource } | null {
  const end = quoteStart ?? text.length;
  const own = text.slice(0, end);
  const sources: ReadonlyArray<[SignatureSource, () => number | null]> = [
    ['html', () => htmlSignatureStart(own, htmlHead)],
    ['delimiter', () => delimiterSignatureStart(own)],
    ['heuristic', () => heuristicSignatureStart(own)],
  ];
  for (const [source, find] of sources) {
    const start = find();
    if (start !== null && start > 0 && start < end && !isBlank(own.slice(start))) return { start, source };
  }
  return null;
}

/** A `cid:` image of the HTML, in document order: its `alt`, the file name of the stored part it points to and that part's `Content-ID`. */
export interface CidImage {
  readonly alt: string;
  readonly filename: string;
  readonly contentId: string;
}

const MARKER = /\[image: ([^\]\n]*)\]/g;

/**
 * Rules 2 and 3 (ADR-0073 §1): an `[image: X]` marker that matches a stored `cid:` image (by `alt` first, else by its file name; each image once, in
 * document order) stays and is recorded; one without a stored image is removed only inside the signature (`[signatureStart, quoteStart)`), the
 * whole line when it stands alone. `map` turns an offset of the input into one of the output.
 */
export function processImageMarkers(
  text: string,
  options: { readonly signatureStart: number | null; readonly quoteStart?: number | null; readonly images: readonly CidImage[] },
): { text: string; removed: number; inlineImages: InlineImageMarker[]; map: (offset: number) => number } {
  const available = [...options.images];
  const take = (label: string): CidImage | undefined => {
    const byAlt = available.findIndex((image) => image.alt === label);
    const index = byAlt >= 0 ? byAlt : available.findIndex((image) => image.filename === label);
    return index < 0 ? undefined : available.splice(index, 1)[0];
  };
  const signatureEnd = options.quoteStart ?? text.length;
  const kept: Array<{ start: number; length: number; contentId: string }> = [];
  const cuts: Array<{ start: number; end: number }> = [];
  for (const match of text.matchAll(MARKER)) {
    const start = match.index;
    const end = start + match[0].length;
    const image = take(match[1] ?? '');
    if (image !== undefined) kept.push({ start, length: match[0].length, contentId: image.contentId });
    else if (options.signatureStart !== null && start >= options.signatureStart && start < signatureEnd) cuts.push(cutFor(text, start, end));
  }
  const map = (offset: number): number => {
    let shift = 0;
    for (const cut of cuts) {
      if (offset >= cut.end) shift += cut.end - cut.start;
      else if (offset > cut.start) return cut.start - shift;
      else break;
    }
    return offset - shift;
  };
  let out = '';
  let last = 0;
  for (const cut of cuts) {
    out += text.slice(last, cut.start);
    last = cut.end;
  }
  out += text.slice(last);
  return { text: out, removed: cuts.length, inlineImages: kept.map((marker) => ({ ...marker, start: map(marker.start) })), map };
}

/** What removing the marker at `[start, end)` removes: its whole line when it stands alone on it, else the marker and one space before it. */
function cutFor(text: string, start: number, end: number): { start: number; end: number } {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', end);
  const lineEnd = newline < 0 ? text.length : newline;
  if (isBlank(text.slice(lineStart, start)) && isBlank(text.slice(end, lineEnd))) {
    return newline < 0 ? { start: Math.max(lineStart - 1, 0), end: lineEnd } : { start: lineStart, end: lineEnd + 1 };
  }
  return { start: text[start - 1] === ' ' ? start - 1 : start, end };
}
