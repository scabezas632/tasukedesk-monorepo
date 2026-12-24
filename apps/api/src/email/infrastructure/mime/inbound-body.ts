import type { InlineImageMarker, SignatureSource } from '../../application/ports/inbound-email-parser.js';
import { replyFragmentsOf } from './reply-fragments.js';

/**
 * The deterministic cleaning and signature detection of an inbound body (ADR-0073 §1, §2): pure functions over the text, no models, no network.
 * Every offset is a UTF-16 index into the text the function receives.
 */

/** Where the quote of the previous message starts (the first quoted fragment `email-reply-parser` finds), as an offset in `text`; `null` when there is none. */
export function quoteStartOf(text: string): number | null {
  const fragments = replyFragmentsOf(text);
  const index = fragments.findIndex((fragment) => fragment.isQuoted());
  if (index <= 0) return null; // no quote, or nothing but a quote: nothing to fold
  const quoted = (fragments[index]?.getContent() ?? '').trimStart();
  const at = text.indexOf(quoted.slice(0, 60));
  return quoted === '' || at <= 0 ? null : at;
}

/**
 * A link written as `text <target>` (Gmail's text/plain) or `text [target]` (html-to-text, for HTML-only mail): the spaces before it and the target,
 * a URL, `mailto:`, `tel:` or (between angle brackets) a bare phone number. It starts only where a run of blanks does: tried at each blank, a long run would be
 * read once per blank.
 */
const LINK = /(?<![ \t])[ \t]*(?:<((?:https?:\/\/|mailto:|tel:)[^\s<>]+|\+?\d[\d ().-]{4,}\d)>|\[((?:https?:\/\/|mailto:|tel:)[^\s[\]]+)\])/gi;
const PHONE_CHAR = /[\d ().-]/;
const BOUNDARY_BEFORE = /[\s(["'¿¡:;,]/;
const digitsOf = (value: string): string => value.replace(/\D/g, '');
/** Room past the target the URL check reads: the one boundary character before the visible text, with margin. */
const LINK_TAIL_MARGIN = 64;

/**
 * The end of the text cleaned so far, `length` characters at most. Review R3-quadratic-link-cleaning: a check reads only this end, never the whole text,
 * so the cleaning stays linear in the size of the body.
 */
export type TailOf = (length: number) => string;

/** More phone characters than this in a row that are not digits end a phone: a displayed phone separates its groups with one or two. */
const MAX_PHONE_SEPARATORS = 3;

/**
 * The digits of the phone number the text ends with: its trailing run of digits, spaces and `().-`, ending in a digit (what `/\+?[\d(][\d ().-]*\d$/`
 * matches), that ends at more than `MAX_PHONE_SEPARATORS` non-digits in a row. Given up past `limit` digits (no longer the number looked for). Review
 * R3-phone-run-rescan: such a run is at most `limit` digits with up to `MAX_PHONE_SEPARATORS` characters around each, so one tail of that length plus the
 * character that ends it decides, whatever run of separators comes before.
 */
function trailingPhoneDigits(tailOf: TailOf, limit: number): string | null {
  const tail = tailOf((limit + 1) * (MAX_PHONE_SEPARATORS + 1));
  if (!/\d/.test(tail.at(-1) ?? '')) return null;
  let digits = '';
  let separators = 0;
  for (let index = tail.length - 1; index >= 0 && PHONE_CHAR.test(tail[index] as string); index -= 1) {
    const char = tail[index] as string;
    if (char >= '0' && char <= '9') {
      digits = char + digits;
      separators = 0;
      if (digits.length > limit) return null;
    } else if (++separators > MAX_PHONE_SEPARATORS) break;
  }
  return digits;
}

/**
 * Whether the text before a link already shows its target (a URL alike without scheme or trailing slash, or the same phone digits), reading only a bounded
 * end of it through `tailOf`. Exported for its tests.
 */
export function repeatedLinkKind(tailOf: TailOf, target: string): 'link' | 'phone' | null {
  if (!/^(?:https?:|mailto:)/i.test(target)) {
    const digits = digitsOf(target);
    return digits.length >= 6 && trailingPhoneDigits(tailOf, digits.length) === digits ? 'phone' : null;
  }
  const full = target.replace(/\/$/, '');
  const bare = full.replace(/^(?:https?:\/\/|mailto:)/i, '');
  // Every candidate is at most `full` and a slash long, and the boundary character before it is one more: the tail decides as the whole text would.
  const tail = tailOf(full.length + LINK_TAIL_MARGIN);
  const lower = tail.toLowerCase();
  const found = [bare, `${bare}/`, full, `${full}/`].some((candidate) => {
    if (!lower.endsWith(candidate.toLowerCase())) return false;
    const before = tail[tail.length - candidate.length - 1];
    return before === undefined || BOUNDARY_BEFORE.test(before);
  });
  return found ? 'link' : null;
}

/**
 * Rule 1 (ADR-0073 §1): `text <url>` (or `text [url]`) becomes `text` when `text` already is that URL (without scheme and trailing slash, `mailto:` alike) or the same
 * phone (same digits, `tel:` or bare). Any other visible text keeps its URL, as ADR-0048 §6 requires.
 */
export function removeRepeatedLinks(text: string): { text: string; links: number; phones: number } {
  // The cleaned text as its pieces (never empty ones), joined once at the end: a growing string read at its end on every link is flattened each time.
  const pieces: string[] = [];
  const keep = (piece: string): void => void (piece === '' ? undefined : pieces.push(piece));
  const tailOf: TailOf = (length) => {
    let tail = '';
    for (let index = pieces.length - 1; index >= 0 && tail.length < length; index -= 1) tail = `${pieces[index] as string}${tail}`;
    return tail.length > length ? tail.slice(-length) : tail;
  };
  let last = 0;
  let links = 0;
  let phones = 0;
  for (const match of text.matchAll(LINK)) {
    keep(text.slice(last, match.index));
    last = match.index + match[0].length;
    const target = match[1] ?? match[2] ?? '';
    const kind = repeatedLinkKind(tailOf, target.replace(/^tel:/i, ''));
    if (kind === 'link') links += 1;
    else if (kind === 'phone') phones += 1;
    else keep(match[0]);
  }
  keep(text.slice(last));
  return { text: pieces.join(''), links, phones };
}

/** A web link of the HTML part, as `anchorsOf` reads it: its visible text and its address. */
export interface LinkAnchor {
  readonly text: string;
  readonly href: string;
}

const WEB_ADDRESS = /^https?:\/\//i;
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

/**
 * Where `label` ends the text of `line` up to `end`, comparing each run of whitespace as one space: the offset it starts at, or `null`. The label must start
 * the line or follow a character that is not part of a word, so `lace` never marks the end of `enlace`.
 */
function labelStart(text: string, lineStart: number, end: number, label: string): number | null {
  let at = end;
  for (let index = label.length - 1; index >= 0; index -= 1) {
    const char = label[index] as string;
    if (char === ' ') {
      if (at <= lineStart || !/\s/.test(text[at - 1] as string)) return null;
      while (at > lineStart && /\s/.test(text[at - 1] as string)) at -= 1;
    } else {
      if (at <= lineStart || text[at - 1] !== char) return null;
      at -= 1;
    }
  }
  return at > lineStart && WORD_CHAR.test(text[at - 1] as string) ? null : at;
}

/**
 * ADR-0108 §4: the link marks of `text`. Each `text <url>` (or html-to-text's `text [url]`) with an `http`/`https` URL is marked only when a link of the HTML
 * has exactly that address and its text is what stands right before it, on the same line (whitespace runs compared as one space); when the links of that
 * address would mark different texts, or none fits, it is left unmarked and the panel keeps showing the URL (§6). Offsets are UTF-16 indexes into `text`.
 */
export function linkMarksOf(text: string, anchors: readonly LinkAnchor[]): Array<{ start: number; length: number; hiddenStart: number; hiddenLength: number; href: string }> {
  if (anchors.length === 0) return [];
  const marks: Array<{ start: number; length: number; hiddenStart: number; hiddenLength: number; href: string }> = [];
  const labelsOf = new Map<string, Set<string>>();
  for (const anchor of anchors) labelsOf.set(anchor.href, (labelsOf.get(anchor.href) ?? new Set()).add(anchor.text));
  let lineStart = 0;
  let read = 0;
  for (const match of text.matchAll(LINK)) {
    const newline = text.slice(read, match.index).lastIndexOf('\n');
    if (newline >= 0) lineStart = read + newline + 1;
    read = match.index;
    const href = match[1] ?? match[2] ?? '';
    if (!WEB_ADDRESS.test(href)) continue;
    const starts = new Set([...(labelsOf.get(href) ?? [])].map((label) => labelStart(text, lineStart, match.index, label)).filter((start): start is number => start !== null && start < match.index));
    const [start] = starts;
    if (starts.size !== 1 || start === undefined) continue;
    marks.push({ start, length: match.index - start, hiddenStart: match.index, hiddenLength: match[0].length, href });
  }
  return marks;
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
  // Only the first time a line says it may have nothing before: the search goes back line by line, not once per time.
  let at = own.lastIndexOf(head);
  while (at > 0) {
    const lineStart = own.lastIndexOf('\n', at - 1) + 1;
    const first = own.indexOf(head, lineStart);
    if (first > 0 && isBlank(own.slice(lineStart, first))) {
      const above = own.slice(0, lineStart).trimEnd();
      const previousStart = above.lastIndexOf('\n') + 1;
      return /^--\s*$/.test(above.slice(previousStart)) ? previousStart : lineStart;
    }
    at = lineStart === 0 ? -1 : own.lastIndexOf(head, lineStart - 1);
  }
  return null;
}

/** Rule 4b: the signature fragment of `email-reply-parser` (`--`, «Enviado desde…», «Sent from…»). */
function delimiterSignatureStart(own: string): number | null {
  const signature = replyFragmentsOf(own).find((fragment) => fragment.isSignature() && !fragment.isQuoted());
  const content = (signature?.getContent() ?? '').trim();
  if (content === '') return null;
  const at = own.lastIndexOf(content.slice(0, 60));
  return at <= 0 ? null : at;
}

const SHORT_LINE = 60;
const CLOSING = /^(?:saludos(?: cordiales)?|un saludo|atte\.?|atentamente|cordialmente|(?:muchas )?gracias|(?:best |kind )?regards|best|thanks|cheers)[\s,.!]*$/iu;
/** The non-phone contacts of a line, shared by `CONTACT_LINE` and `CONTACT_TOKEN`: a URL, an address, a domain or an `[image: …]` marker. */
const CONTACT_TOKEN_SOURCE = String.raw`(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S*)?|\[image: [^\]]*\]`;
/** A contact line: a phone, URL, address or `[image: …]` marker, alone or after a short label such as `Tel.` or `Web:`. */
const CONTACT_LINE = new RegExp(String.raw`^(?:[\p{L}.]{1,12}:?\s*)?(?:\+?[\d(][\d ().-]{5,}\d|${CONTACT_TOKEN_SOURCE})$`, 'iu');
/** The URLs, addresses, domains and `[image: …]` markers of a line: digits inside them are part of a contact, not content. */
const CONTACT_TOKEN = new RegExp(CONTACT_TOKEN_SOURCE, 'giu');
/** A run of phone characters with a digit, as `trailingPhoneDigits` reads them. */
const DIGIT_RUN = /[\d(][\d ().-]*\d|\d/g;
/** A phone has 7 (a local number) to 15 (E.164) digits. */
const PHONE_DIGITS = { min: 7, max: 15 } as const;

/**
 * Whether every digit of a closing-block line reads as a phone number: the line is a contact line and each run of phone characters outside its URLs and
 * addresses is one phone (`trailingPhoneDigits` takes all its digits, 7 to 15). An order or invoice number, a tracking code or an amount is content.
 */
function digitsReadAsPhones(text: string): boolean {
  const runs = text.replace(CONTACT_TOKEN, ' ').match(DIGIT_RUN) ?? [];
  if (runs.length === 0) return true;
  if (!CONTACT_LINE.test(text)) return false;
  return runs.every((run) => {
    const digits = digitsOf(run);
    return digits.length >= PHONE_DIGITS.min && trailingPhoneDigits((length) => run.slice(-length), PHONE_DIGITS.max) === digits;
  });
}

/**
 * Rule 4c, the closing-block heuristic. On the customer's own text (before the quote), the block is the last paragraph (the lines after the last
 * blank line) or, when the last paragraph has a closing line («Saludos», «Atte.», «Gracias», «Regards», ...), the lines after it. It is a signature
 * when ALL of these hold:
 * - some text comes before the block (a message that is only the block never folds);
 * - it has at least 2 lines and every line is at most 60 characters;
 * - at least one line is a contact line (`CONTACT_LINE`: the whole line is a phone, URL, address or `[image: …]`, maybe after a short label);
 * - and it follows a closing line (in its paragraph or as the paragraph just above), or has 2+ contact lines, or has 3+ lines;
 * - every digit in it reads as a phone (`digitsReadAsPhones`), so an order number, invoice, tracking code or amount stays visible. On purpose, this
 *   also leaves a signature with a postal address (a street or floor number) unfolded: customer content must never hide, and an unfolded signature is
 *   harmless.
 * A sentence that mentions a link or a phone is not a contact line, so an ordinary last paragraph does not fold. Returns the block's first line offset.
 */
export function heuristicSignatureStart(own: string): number | null {
  const lines = linesOf(own.trimEnd());
  let first = lines.length;
  while (first > 0 && !isBlank(lines[first - 1]?.text ?? '')) first -= 1;
  const paragraph = lines.slice(first);
  const above = lines.slice(0, first).filter((line) => !isBlank(line.text));
  const closing = paragraph.findLastIndex((line) => CLOSING.test(line.text.trim()));
  const block = closing >= 0 ? paragraph.slice(closing + 1) : paragraph;
  const closed = closing >= 0 || CLOSING.test(above.at(-1)?.text.trim() ?? '');
  const textBefore = closing > 0 || above.length > 0;
  const contacts = block.filter((line) => CONTACT_LINE.test(line.text.trim())).length;
  const valid = textBefore && block.length >= 2 && block.every((line) => line.text.length <= SHORT_LINE) && contacts >= 1 && (closed || contacts >= 2 || block.length >= 3) &&
    block.every((line) => digitsReadAsPhones(line.text.trim()));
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

const MARKER_OPEN = '[image: ';

/**
 * The `[image: X]` markers of a text, X on one line. When a line ends before the bracket that closes one, no other of that line has it either: the search goes on
 * in the next line, so a text of nothing but broken ones is read once.
 */
function* imageMarkersOf(text: string): Generator<{ readonly start: number; readonly end: number; readonly label: string }> {
  const close = /[\]\n]/g;
  let start = text.indexOf(MARKER_OPEN);
  while (start >= 0) {
    close.lastIndex = start + MARKER_OPEN.length;
    const closing = close.exec(text);
    if (closing === null) return;
    const end = closing.index + 1;
    if (closing[0] === ']') yield { start, end, label: text.slice(start + MARKER_OPEN.length, closing.index) };
    start = text.indexOf(MARKER_OPEN, end);
  }
}

/** How Outlook writes a pasted picture in its text/plain part: by the `Content-ID` of the file. */
const CID_MARKER = /\[cid:([^[\]\s]+)\]/gi;

/** A marker already known to stand for one file: where it starts and the `Content-ID` of the file. */
export interface LocatedImage {
  readonly start: number;
  readonly contentId: string;
}

/**
 * ADR-0166 §3: each `[cid:X]` of a file of the e-mail written as `[image: <file name>]`, the one marker the rest of the system knows, with where it stands in the
 * new text: the `Content-ID` says which file it is, when several share a name. One of no file of the e-mail, or whose name cannot be written, stays as it is.
 */
export function placeCidMarkers(text: string, files: ReadonlyArray<{ readonly filename: string; readonly contentId: string | null }>): { readonly text: string; readonly located: readonly LocatedImage[] } {
  const located: LocatedImage[] = [];
  let out = '';
  let last = 0;
  const byId = new Map(files.toReversed().map((file) => [file.contentId?.toLowerCase(), file])); // the first file of an id
  for (const match of text.matchAll(CID_MARKER)) {
    const file = byId.get((match[1] ?? '').toLowerCase());
    if (file?.contentId == null || !isWritableLabel(file.filename)) continue;
    out += text.slice(last, match.index);
    located.push({ start: out.length, contentId: file.contentId });
    out += `[image: ${file.filename}]`;
    last = match.index + match[0].length;
  }
  return { text: out + text.slice(last), located };
}

/** Whether a label may be the X of an `[image: X]` marker: something, on one line and without the bracket that ends it. */
export const isWritableLabel = (label: string): boolean => label !== '' && !/[\]\n\r]/.test(label);

/**
 * Rules 2 and 3 (ADR-0073 §1): an `[image: X]` marker that matches a stored `cid:` image (by `alt` first, else by its file name; each image once, in
 * document order) stays and is recorded; one without a stored image is removed only inside the signature (`[signatureStart, quoteStart)`), the
 * whole line when it stands alone. A marker of `located` is that file's, whatever its label (ADR-0166 §3). `map` turns an offset of the input into one of the output.
 */
export function processImageMarkers(
  text: string,
  options: { readonly signatureStart: number | null; readonly quoteStart?: number | null; readonly images: readonly CidImage[]; readonly located?: readonly LocatedImage[] },
): { text: string; removed: number; inlineImages: InlineImageMarker[]; map: (offset: number) => number } {
  const located = new Map((options.located ?? []).map((image) => [image.start, image.contentId]));
  const placed = new Set(located.values());
  const available = options.images.filter((image) => !placed.has(image.contentId));
  const take = (label: string): CidImage | undefined => {
    const byAlt = available.findIndex((image) => image.alt === label);
    const index = byAlt >= 0 ? byAlt : available.findIndex((image) => image.filename === label);
    return index < 0 ? undefined : available.splice(index, 1)[0];
  };
  const signatureEnd = options.quoteStart ?? text.length;
  const kept: Array<{ start: number; length: number; contentId: string }> = [];
  const cuts: Array<{ start: number; end: number }> = [];
  for (const { start, end, label } of imageMarkersOf(text)) {
    const contentId = located.get(start) ?? take(label)?.contentId;
    if (contentId !== undefined) kept.push({ start, length: end - start, contentId });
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
  // Over the blanks around it, never to the ends of its line: a line of megabytes may have one marker after another.
  const blankAt = (index: number): boolean => index >= 0 && index < text.length && text[index] !== '\n' && isBlank(text[index] as string);
  let lineStart = start;
  while (blankAt(lineStart - 1)) lineStart -= 1;
  let lineEnd = end;
  while (blankAt(lineEnd)) lineEnd += 1;
  if ((lineStart === 0 || text[lineStart - 1] === '\n') && (lineEnd === text.length || text[lineEnd] === '\n')) {
    return lineEnd === text.length ? { start: Math.max(lineStart - 1, 0), end: lineEnd } : { start: lineStart, end: lineEnd + 1 };
  }
  return { start: text[start - 1] === ' ' ? start - 1 : start, end };
}
