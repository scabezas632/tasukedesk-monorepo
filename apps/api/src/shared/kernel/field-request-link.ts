/** ADR-0145 §6: where the API serves the page of a field request; its token follows. Two contexts need it: ticketing builds the link, email takes it out of what a customer quotes. */
export const FIELD_REQUEST_PATH = '/v1/public/field-requests/';

/** The path as it reads once its slashes are decoded, or as Proofpoint v2 rewrites it (`_` for `/`, `-2D` for `-`). */
const MARKER = /[/_]v1[/_]public[/_]field-(?:2d)?requests[/_]/i;
/** A slash encoded any number of times, as the addresses that wrap another one carry it, or as an HTML entity. */
const ENCODED_SLASH = /%(?:25)*2f|&#(?:x2f|47);/gi;
const WORD_BREAK = /<wbr\s*\/?>/gi;
/** What may hold an address: in a text, what stands between spaces, quotes and angle brackets, with its brackets when they hold only that; in HTML, `<wbr>` included (Gmail breaks long addresses with it). */
const TEXT_RUN = /<[^\s<>"']+>|[^\s<>"']+/g;
const HTML_RUN = /[^\s<>"']+(?:<wbr\s*\/?>[^\s<>"']*)*/gi;
const SCHEME = /https?/i;
const WHOLE_TOKEN = /^[\w-]+\.[\w-]+\.[\w-]{43}/;
/** The next line of a token a mail program broke, with the marks of its quote. */
const NEXT_LINE = /[ \t]*\r?\n[>| \t]*([\w.-]+)/y;
const MAX_TOKEN_LINES = 40;
const CLOSING_PUNCTUATION = '.,;:!?)]}';

/**
 * ADR-0145 §5: a text or an HTML body without the links of field requests, for what the API keeps of an inbound e-mail: the answer to the e-mail that carried one quotes
 * it, and a link that still works must be nowhere an agent or an integration reads. The address goes whole, also when a security product wrapped it into its own; the rest
 * of the text stays exactly as it was. Every run is read once, so the time grows with the length of the text whatever it says.
 */
export function withoutFieldRequestLinks(body: string, kind: 'text' | 'html'): string {
  const runs = new RegExp(kind === 'html' ? HTML_RUN : TEXT_RUN);
  const kept: string[] = [];
  let from = 0;
  for (let found = runs.exec(body); found !== null; found = runs.exec(body)) {
    const run = found[0];
    const address = run.replace(WORD_BREAK, '').replace(ENCODED_SLASH, '/');
    const marker = MARKER.exec(address);
    if (marker === null) continue;
    const scheme = address.search(SCHEME);
    // What is glued before the address stays (`aquí:https://…`); without a scheme to tell where it starts, or with one broken by a `<wbr>`, the whole run goes.
    const start = run.startsWith('<') || scheme < 0 || scheme > marker.index ? 0 : Math.max(0, run.search(SCHEME));
    const end = kind === 'text' ? endOfBrokenToken(body, runs.lastIndex, address.slice(marker.index + marker[0].length)) : runs.lastIndex;
    kept.push(body.slice(from, found.index + start));
    from = end - closingPunctuationOf(body, found.index + start, end);
    runs.lastIndex = end;
  }
  return from === 0 && kept.length === 0 ? body : kept.join('') + body.slice(from);
}

/** Where the link ends: `end`, or the end of the line that completes its token when it was broken over several. */
function endOfBrokenToken(body: string, end: number, first: string): number {
  let token = first;
  const next = new RegExp(NEXT_LINE);
  next.lastIndex = end;
  for (let line = 0; line < MAX_TOKEN_LINES && !WHOLE_TOKEN.test(token); line += 1) {
    const piece = next.exec(body);
    if (piece === null) return end; // not a token that works: the lines after it are the customer's
    token += piece[1] as string;
  }
  return WHOLE_TOKEN.test(token) ? Math.max(end, next.lastIndex) : end;
}

/** How many characters at the end of a link are the punctuation of its sentence. */
function closingPunctuationOf(body: string, start: number, end: number): number {
  let count = 0;
  while (end - count > start && CLOSING_PUNCTUATION.includes(body.charAt(end - count - 1))) count += 1;
  return count;
}
