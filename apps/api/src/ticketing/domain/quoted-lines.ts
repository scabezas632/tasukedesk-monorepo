/** A line of a quote, as mail programs and Markdown mark it. */
const QUOTED = /^\s*>/u;
/** «El <date>, <name> <address> escribió:», as the intake tells it (ADR-0167 §1). It wraps at 70-odd characters. */
const ANNOUNCES_FROM = /^(?:el|on|em|le|am)\s/iu;
const ANNOUNCES_TO = /\s(?:escribió|wrote|escreveu|a écrit|schrieb)\s?:$/iu;
const MAX_ANNOUNCING_LINES = 4;
/** One character at each side is enough to tell one, and takes the same time whatever the length of the line: outsiders write it. */
const ADDRESS = /[^\s@<>()]@[^\s@<>()]/u;
/** «-----Original Message-----», or the headers «De / Enviado» of Outlook and of any forward, which some programs write in bold. */
const DIVIDER = /^-{3,}[^-|]+-{3,}$/u;
const FROM = /^(?:de|from|von)\s?:/iu;
const SENT = /^(?:enviado(?: el)?|sent|fecha|date|data|envoyé|gesendet|para|to|an|à)\s?:/iu;

const plain = (line: string | undefined): string => (line ?? '').replaceAll('*', '').trim();

/** Where the line that announces a quote starts, when it ends at `last`; `undefined` when nothing there announces one. */
function announcementEndingAt(lines: readonly string[], last: number): number | undefined {
  let words = '';
  for (let at = last; at >= 0 && at > last - MAX_ANNOUNCING_LINES && plain(lines[at]) !== ''; at -= 1) {
    words = `${plain(lines[at])} ${words}`.trim();
    if (!words.endsWith(':')) return undefined;
    if (ANNOUNCES_FROM.test(words) && ANNOUNCES_TO.test(words)) return at;
  }
  const line = plain(lines[last]);
  return line.endsWith(':') && ADDRESS.test(line) ? last : undefined; // in another language: it says an address, and a quote is under it
}

/** Whether a message that nothing marks starts at this line: where it ends cannot be known. */
function opensUnmarked(lines: readonly string[], at: number): boolean {
  const line = plain(lines[at]);
  if (DIVIDER.test(line)) return true;
  if (FROM.test(line)) return lines.slice(at + 1, at + 4).some((next) => SENT.test(plain(next)));
  const from = ANNOUNCES_TO.test(line) ? announcementEndingAt(lines, at) : undefined;
  return from !== undefined && ADDRESS.test(lines.slice(from, at + 1).join(' '));
}

/** Whether what comes under this line, empty ones aside, is a quote with its marks. */
function isQuotedAfter(lines: readonly string[], at: number): boolean {
  const next = lines.slice(at + 1).find((other) => plain(other) !== '');
  return next !== undefined && QUOTED.test(next);
}

/**
 * ADR-0191 §3: a text without the lines it quotes, wherever they are, nor the one that announces them, when only what its author wrote may be told. What the intake found
 * (`quoteStart`) is not enough: it marks nothing when the answer is under the quote, and an imported message has no marks. A quote without its own goes to the end of the text:
 * it is better to leave out something of theirs than to tell something of somebody else.
 */
export function withoutQuotedLines(text: string): string {
  const lines = text.split(/\r?\n/u);
  const kept: string[] = [];
  let quotes = false;
  for (const [at, line] of lines.entries()) {
    if (QUOTED.test(line)) {
      quotes = true;
      let last = kept.length - 1;
      while (last >= 0 && plain(kept[last]) === '') last -= 1;
      const from = last < 0 ? undefined : announcementEndingAt(kept, last);
      if (from !== undefined) kept.length = from;
      continue;
    }
    if (opensUnmarked(lines, at) && !isQuotedAfter(lines, at)) {
      const from = DIVIDER.test(plain(line)) || FROM.test(plain(line)) ? undefined : announcementEndingAt(kept.concat(line), kept.length);
      kept.length = from ?? kept.length;
      quotes = true;
      break;
    }
    kept.push(line);
  }
  return quotes ? kept.join('\n').replace(/\n{3,}/gu, '\n\n').trim() : text;
}
