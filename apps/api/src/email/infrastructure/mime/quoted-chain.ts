import type { QuotedMessageMarker, TextSpan } from '../../application/ports/inbound-email-parser.js';

/**
 * The messages an e-mail quotes, told apart in its text (ADR-0167 §1): a pure function, no models, no network. It reads the two shapes mail programs write: the
 * line «El …, X escribió:» over a quote marked with `>` (Gmail, Apple Mail, Thunderbird), and the block of headers «De / Enviado / Para / Asunto» (Outlook, any forward).
 * Every offset is a UTF-16 index into the text it receives. It only answers what covers the text to its end: anything else is not a history (§5).
 */
export interface QuotedChain {
  /** In the order of the text: the newest first, as mail programs write them. */
  readonly messages: readonly QuotedMessageMarker[];
  /** The e-mail forwards the messages (its first one says so, or nothing was written before it): they are what it says, not the history of a reply. */
  readonly forwarded: boolean;
}

const MAX_QUOTED_MESSAGES = 50;
/** An «X wrote:» line wraps at 70-odd characters; a block of headers may list many recipients. */
const MAX_ATTRIBUTION_LINES = 4;
const MAX_ATTRIBUTION_LENGTH = 500;
const MAX_HEADER_LINES = 25;
/** The recipients of the last header, one per line. */
const MAX_RECIPIENT_LINES = 100;

interface Line {
  /** Where its words start, after the `>` marks of its level. */
  readonly at: number;
  readonly words: string;
  readonly depth: number;
  /** Where the line itself starts. */
  readonly start: number;
}

/** Where a quoted message opens: the line it starts at, the line its text starts at, the level of its text and who and when, as written. */
interface Opening {
  readonly first: number;
  readonly next: number;
  readonly depth: number;
  readonly author: TextSpan | null;
  readonly date: TextSpan | null;
  readonly forwarded: boolean;
}

function lineAt(raw: string, start: number): Line {
  let at = 0;
  let depth = 0;
  for (;;) {
    const mark = raw[at] === ' ' ? at + 1 : at;
    if (raw[mark] !== '>') break;
    depth += 1;
    at = mark + 1;
  }
  const blanks = raw.length - raw.slice(at).trimStart().length;
  return { at: start + blanks, words: raw.slice(blanks).trimEnd(), depth, start };
}

function linesOf(text: string): Line[] {
  let start = 0;
  return text.split('\n').map((raw) => {
    const line = lineAt(raw, start);
    start += raw.length + 1;
    return line;
  });
}

type HeaderKey = 'FROM' | 'SENT' | 'TO' | 'COPY' | 'SUBJECT';
/** The names of the headers in the languages of our customers' mail programs: Spanish, English, Portuguese, French and German. */
const HEADER_NAMES: ReadonlyArray<readonly [HeaderKey, string]> = [
  ['FROM', 'from|de|von'],
  ['SENT', 'sent|date|enviado(?: el)?|enviada(?: em)?|fecha|data|envoyé|gesendet|datum'],
  ['TO', 'to|para|à|an'],
  ['COPY', 'cc|cco|bcc|cci'],
  ['SUBJECT', 'subject|asunto|assunto|objet|betreff'],
];
/** A header at the start of a line, its name maybe in the `*bold*` some programs write in their text. */
const HEADERS = HEADER_NAMES.map(([key, names]) => [key, new RegExp(String.raw`^\*{0,2}(?:${names})\s?\*{0,2}\s?:\*{0,2}\s*`, 'iu')] as const);

function headerOf(line: Line): { readonly key: HeaderKey; readonly value: number } | undefined {
  for (const [key, pattern] of HEADERS) {
    const match = pattern.exec(line.words);
    if (match !== null) return { key, value: match[0].length };
  }
  return undefined;
}

/** `[from, to)` of a line without the blanks, quotes and `*` around it; `null` when nothing is left. */
function spanOf(words: string, from: number, to: number, positionOf: (index: number) => number): TextSpan | null {
  const around = /[\s*"'“”,;]/;
  let start = from;
  let end = to;
  while (start < end && around.test(words[start] as string)) start += 1;
  while (end > start && around.test(words[end - 1] as string)) end -= 1;
  return start === end ? null : { start: positionOf(start), length: positionOf(end - 1) + 1 - positionOf(start) };
}

/** Where a name ends: at its address (`<…>`, `(<…>)`, `[mailto:…]`). An address alone is the name. */
function nameEnd(words: string, from: number): number {
  const address = words.slice(from).search(/<|mailto:/i);
  if (address === -1) return words.length;
  // Back over what opens the address, never a pattern that starts at every blank: a run of them would be read once per blank.
  let end = from + address;
  while (end > from && /[\s([]/.test(words[end - 1] as string)) end -= 1;
  return end === from ? words.length : end;
}

/** `9:15`, `9.15` or `9 h 15`, as the programs of these languages write it. */
const TIME_OF_DAY = /\d\s?[:.h]\s?\d{2}(?!\d)/i;
const RULE = /^[_\-–—=*]{5,}$/;
const ORIGINAL = /^-{2,}\s?(?:original message|mensaje original|mensagem original|message d'origine|ursprüngliche nachricht)\s?-{2,}$/i;
const FORWARDED = /^(?:-{2,}\s?(?:forwarded message|mensaje reenviado|mensagem encaminhada|message transféré|weitergeleitete nachricht)\s?-{2,}|(?:begin forwarded message|inicio del mensaje reenviado|início da mensagem encaminhada|début du message réexpédié)\s?:)$/i;

/** A block of headers that starts at `index`: a sender, a date and a subject or a recipient, each once, with the rule or the title above it. */
function headerBlockAt(lines: readonly Line[], index: number, floor: number): Opening | undefined {
  const from = lines[index] as Line;
  const sender = headerOf(from);
  if (sender?.key !== 'FROM' || sender.value === from.words.length) return undefined;
  const found = new Map<HeaderKey, { readonly line: Line; readonly value: number }>([['FROM', { line: from, value: sender.value }]]);
  let last = index;
  for (let at = index + 1; at < Math.min(lines.length, index + MAX_HEADER_LINES); at += 1) {
    const line = lines[at] as Line;
    if (line.words === '') {
      const next = lines[at + 1];
      if (found.has('SUBJECT') || next === undefined || headerOf(next) === undefined) break;
      continue;
    }
    if (line.depth !== from.depth) break;
    const header = headerOf(line);
    if (header === undefined) continue; // the rest of a long header
    if (found.has(header.key)) break;
    found.set(header.key, { line, value: header.value });
    last = at;
  }
  const sent = found.get('SENT');
  if (sent === undefined) return undefined;
  // «De: Bodega / Para: Tienda / Fecha: 12-10 / Asunto: Pedido» is a form, not a message: a block says the address of somebody, or a subject and the time it was sent.
  const saysAddress = [found.get('FROM'), found.get('TO')].some((header) => header?.line.words.includes('@') === true);
  if (saysAddress ? !found.has('SUBJECT') && !found.has('TO') : !found.has('SUBJECT') || !TIME_OF_DAY.test(sent.line.words)) return undefined;
  // The recipients may be the last header, and go on in the next lines.
  for (const end = last + MAX_RECIPIENT_LINES; last < end && /[,;]$/.test(lines[last]?.words ?? '') && (lines[last + 1]?.words ?? '').includes('@'); ) last += 1;
  let first = index;
  let forwarded = false;
  for (let at = index - 1, titles = 0; at >= floor && titles < 2; at -= 1) {
    const { words } = lines[at] as Line;
    if (words === '') continue;
    if (!RULE.test(words) && !ORIGINAL.test(words) && !FORWARDED.test(words)) break;
    forwarded ||= FORWARDED.test(words);
    first = at;
    titles += 1;
  }
  const inLine = (line: Line) => (position: number): number => line.at + position;
  return {
    first,
    next: last + 1,
    depth: from.depth,
    author: spanOf(from.words, sender.value, nameEnd(from.words, sender.value), inLine(from)) ?? spanOf(from.words, sender.value, from.words.length, inLine(from)),
    date: spanOf(sent.line.words, sent.value, sent.line.words.length, inLine(sent.line)),
    forwarded,
  };
}

const ATTRIBUTION_START = /^(?:el|on|em|le|am)\s/iu;
const ATTRIBUTION_END = /\s(?:escribió|wrote|escreveu|a écrit|schrieb)\s?:$/iu;
/** A time of day with its half and its zone, after which the name starts; without one, the year. */
const TIME = /\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s?[ap]\.?\s?m\b\.?)?(?:\s(?:GMT|UTC)(?:[+-]\d{1,2}(?::?\d{2})?)?)?/giu;
const YEAR = /\b\d{4}\b/g;

/** A line «El <date>, <name> <address> escribió:» that starts at `index`, wrapped or not, over the quote it announces. */
function attributionAt(lines: readonly Line[], index: number): Opening | undefined {
  const opening = lines[index] as Line;
  const lead = ATTRIBUTION_START.exec(opening.words);
  if (lead === null) return undefined;
  let words = '';
  const origins: Array<{ readonly from: number; readonly at: number }> = [];
  let last = index;
  for (; last < Math.min(lines.length, index + MAX_ATTRIBUTION_LINES); last += 1) {
    const line = lines[last] as Line;
    if (line.words === '' || line.depth !== opening.depth || words.length + line.words.length > MAX_ATTRIBUTION_LENGTH) return undefined;
    if (words !== '') words += ' ';
    origins.push({ from: words.length, at: line.at });
    words += line.words;
    if (ATTRIBUTION_END.test(words)) break;
  }
  const verb = ATTRIBUTION_END.exec(words);
  if (verb === null) return undefined;
  const text = lines.slice(last + 1, last + 1 + MAX_ATTRIBUTION_LINES).find((line) => line.words !== '');
  // Without a deeper quote under it, only a line that says an address is one: «On Monday the client wrote:» is a sentence.
  if (text === undefined || text.depth < opening.depth || (text.depth === opening.depth && !/<[^<>\s]+@[^<>\s]+>/.test(words))) return undefined;
  const said = words.slice(0, verb.index);
  const when = [...said.matchAll(TIME)].at(-1) ?? [...said.matchAll(YEAR)].at(-1);
  if (when === undefined) return undefined;
  const dateEnd = when.index + when[0].length;
  const positionOf = (position: number): number => {
    const origin = origins.findLast((candidate) => candidate.from <= position) as { from: number; at: number };
    return origin.at + position - origin.from;
  };
  return {
    first: index,
    next: last + 1,
    depth: text.depth,
    author: spanOf(said, dateEnd, Math.min(nameEnd(said, dateEnd), said.length), positionOf) ?? spanOf(said.replace(/[()<>]/g, ' '), dateEnd, said.length, positionOf),
    date: spanOf(said, lead[0].length, dateEnd, positionOf),
    forwarded: false,
  };
}

export function quotedChainOf(text: string): QuotedChain {
  const lines = linesOf(text);
  // The shallowest level of the text from each line to the end: a quote that goes back to a shallower one is not the end of the message.
  const shallowest = new Array<number>(lines.length + 1).fill(Number.POSITIVE_INFINITY);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] as Line;
    shallowest[index] = Math.min(shallowest[index + 1] as number, line.words === '' ? Number.POSITIVE_INFINITY : line.depth);
  }
  const openings: Opening[] = [];
  let floor = 0;
  for (let index = 0; index < lines.length && openings.length < MAX_QUOTED_MESSAGES; index += 1) {
    if ((lines[index] as Line).words === '') continue;
    const opening = attributionAt(lines, index) ?? headerBlockAt(lines, index, floor);
    if (opening === undefined || (shallowest[opening.next] as number) < opening.depth) continue;
    openings.push(opening);
    floor = opening.next;
    index = opening.next - 1;
  }
  const startOf = (line: number): number => lines[line]?.start ?? text.length;
  const messages = openings.map(({ first, next, depth, author, date }, index): QuotedMessageMarker => {
    const start = startOf(first);
    const end = index + 1 < openings.length ? startOf((openings[index + 1] as Opening).first) : text.length;
    return { start, length: end - start, textStart: Math.min(startOf(next), end), depth, author, date };
  });
  const [head] = openings;
  return { messages, forwarded: head !== undefined && (head.forwarded || text.slice(0, startOf(head.first)).trim() === '') };
}
