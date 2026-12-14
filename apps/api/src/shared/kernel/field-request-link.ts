/** ADR-0145 §6: where the API serves the page of a field request; its token follows. Two contexts need it: ticketing builds the link, email takes it out of what a customer quotes. */
export const FIELD_REQUEST_PATH = '/v1/public/field-requests/';

/** A slash as written, encoded any number of times (an address that wraps another one carries it so), as an HTML entity, or as Proofpoint v2 writes it (`_`, and `-2D` for `-`). */
const SLASH = String.raw`(?:[/_]|%(?:25)*2f|&#(?:x2f|47);|&sol;)`;
const MARKER = new RegExp(`${SLASH}v1${SLASH}public${SLASH}field-(?:2d)?requests${SLASH}`, 'gi');
const SCHEME = /https?(?=:|%|-3a|&)/gi;
/** A token that works: two parts and a signature of 43 characters. */
const WHOLE_TOKEN = /[\w-]+\.[\w-]+\.[\w-]{43}/y;
const TOKEN_CHARACTERS = /[\w-]*/y;
/** What an address is made of in a text: anything but spaces, quotes and angle brackets. In HTML, `<wbr>` too: Gmail breaks long addresses with it. */
const ADDRESS = /[^\s<>"']*/y;
const HTML_RUN = /[^\s<>"']+(?:<wbr\s*\/?>[^\s<>"']*)*/gi;
const WORD_BREAK = /<wbr\s*\/?>/gi;
/** The end of a line and the marks of the quote that starts the next one, between two lines with something written. */
const LINE_BREAK = /\r?\n[>| \t]*(?=[^\s>|])/g;
const CLOSING_PUNCTUATION = '.,;:!?)]}';

/**
 * ADR-0145 §5: a text or an HTML body without the links of field requests, for what the API keeps of an inbound e-mail: the answer to the e-mail that carried one quotes
 * it, and a link that still works must be nowhere an agent or an integration reads. The address goes whole, also when a security product wrapped it into its own or a mail
 * program broke it over several lines; the rest of the text stays exactly as it was. The time grows with the length of the body, whatever it says.
 */
export function withoutFieldRequestLinks(body: string, kind: 'text' | 'html'): string {
  const links = kind === 'html' ? linksInHtml(body) : linksInText(body);
  if (links.length === 0) return body;
  const kept: string[] = [];
  let from = 0;
  for (const [start, end] of links) {
    kept.push(body.slice(from, Math.max(from, start)));
    from = Math.max(from, end);
  }
  return kept.join('') + body.slice(from);
}

type Range = readonly [start: number, end: number];

function linksInHtml(body: string): Range[] {
  const links: Range[] = [];
  for (const found of body.matchAll(HTML_RUN)) {
    const address = found[0].replace(WORD_BREAK, '');
    const marker = address.search(new RegExp(MARKER, 'i'));
    if (marker < 0) continue;
    const scheme = address.search(new RegExp(SCHEME, 'i'));
    // What is glued before the address stays; without a scheme to tell where it starts, or with one broken by a `<wbr>`, the whole run goes.
    const start = found.index + (scheme < 0 || scheme > marker ? 0 : Math.max(0, found[0].search(new RegExp(SCHEME, 'i'))));
    links.push([start, withoutClosingPunctuation(body, start, found.index + found[0].length)]);
  }
  return links;
}

/** The links are looked for with the lines joined, so it does not matter where one was broken, and told by their place in the body as it is. */
function linksInText(body: string): Range[] {
  const lines = joinedLines(body);
  const links: Range[] = [];
  /** Where what was not looked at yet starts: every link is looked for after the last one, so nothing is read twice. */
  let seen = 0;
  /** How far a run with no whole token in it goes: a marker written with nothing but token characters (`_v1_public_…`) can be inside one, and would read it all again. */
  let cut = 0;
  for (const marker of lines.text.matchAll(MARKER)) {
    if (marker.index < seen) continue;
    const runStart = lastGap(lines.text, seen, marker.index) + 1;
    let first: number | undefined;
    for (const scheme of lines.text.slice(runStart, marker.index).matchAll(SCHEME)) {
      const at = runStart + scheme.index;
      // An address that starts its line is another one than what the line before ends with.
      if (first === undefined || lines.startsLine(at)) first = at;
    }
    const path = marker.index + marker[0].length;
    let last = path;
    if (path >= cut) {
      const token = endOf(WHOLE_TOKEN, lines.text, path);
      if (token === undefined) cut = endOf(TOKEN_CHARACTERS, lines.text, path) ?? path;
      last = token ?? path;
    }
    const tail = lines.placeOf(last - 1) + 1;
    const end = endOf(ADDRESS, body, tail) ?? tail;
    seen = last + (end - tail);
    const start = lines.placeOf(first ?? runStart);
    links.push(body[start - 1] === '<' && body[end] === '>' ? [start - 1, end + 1] : [start, withoutClosingPunctuation(body, start, end)]);
  }
  return links;
}

/** Where what `pattern` (sticky) matches at `from` ends; `undefined` when nothing there does. */
function endOf(pattern: RegExp, text: string, from: number): number | undefined {
  const at = new RegExp(pattern);
  at.lastIndex = from;
  return at.test(text) ? at.lastIndex : undefined;
}

/** Where the last character that is in no address stands in `[from, to)`, or just before `from`. */
function lastGap(text: string, from: number, to: number): number {
  let at = to - 1;
  while (at >= from && !/[\s<>"']/.test(text.charAt(at))) at -= 1;
  return at;
}

interface JoinedLines {
  readonly text: string;
  /** The place in the body of a character of `text`. */
  placeOf(index: number): number;
  startsLine(index: number): boolean;
}

function joinedLines(body: string): JoinedLines {
  const pieces: string[] = [];
  /** Where each line starts in the joined text, and how much was taken out before it. */
  const starts: number[] = [0];
  const removed: number[] = [0];
  let from = 0;
  let length = 0;
  for (const found of body.matchAll(LINE_BREAK)) {
    pieces.push(body.slice(from, found.index));
    length += found.index - from;
    from = found.index + found[0].length;
    starts.push(length);
    removed.push(from - length);
  }
  pieces.push(body.slice(from));
  const lineOf = (index: number): number => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((starts[middle] as number) <= index) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  return { text: pieces.join(''), placeOf: (index) => index + (removed[lineOf(index)] as number), startsLine: (index) => index > 0 && starts[lineOf(index)] === index };
}

/** The end of a link without the punctuation of its sentence. */
function withoutClosingPunctuation(body: string, start: number, end: number): number {
  let last = end;
  while (last > start && CLOSING_PUNCTUATION.includes(body.charAt(last - 1))) last -= 1;
  return last;
}
