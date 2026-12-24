import type { MessageEmailInlineImagesItem, MessageLink, MessageTable, QuotedMessage } from '@tasuke/sdk';
import { type BodyRun, bodyRuns } from './email-message';

/** As much of a message as its history is read from. */
export interface EmailWithHistory {
  readonly body: string;
  readonly attachments: Parameters<typeof bodyRuns>[3];
  readonly links?: readonly MessageLink[] | undefined;
  readonly tables?: readonly MessageTable[] | undefined;
  readonly email?: { readonly inlineImages: readonly MessageEmailInlineImagesItem[]; readonly quotedMessages?: readonly QuotedMessage[] | undefined } | null | undefined;
}

/** A message the e-mail quotes, as the panel draws it: who and when as the e-mail wrote them (never verified), `null` when it does not say. */
export interface HistoryMessage {
  /** Where it starts in the body: its key in a list. */
  readonly start: number;
  readonly author: string | null;
  readonly date: string | null;
  readonly runs: readonly BodyRun[];
}

/** A piece of the body on one line: a long header wraps, maybe with the `>` of its level. */
function wordsOf(body: string, span: { readonly start: number; readonly length: number } | null): string | null {
  const lines = span === null ? [] : body.slice(span.start, span.start + span.length).split('\n');
  const words = lines.map((line, index) => (index === 0 ? line : line.replace(/^[\s>]+/, '')).trim()).filter((line) => line !== '').join(' ');
  return words === '' ? null : words;
}

/** The marks `>` of `depth` levels at the start of a line, with the space after them; a deeper mark is of the text. */
function prefixLength(line: string, depth: number): number {
  let at = 0;
  for (let level = 0; level < depth; level += 1) {
    const mark = line[at] === ' ' ? at + 1 : at;
    if (line[mark] !== '>') break;
    at = mark + 1;
  }
  return at > 0 && line[at] === ' ' ? at + 1 : at;
}

/**
 * The words of a quoted message without the marks of its level, the blank lines around it and more than one blank line in a row, and how to move a mark of the
 * body to them: a mark moves only when the text under it is still the same, so a link or an image is never drawn over other words.
 */
function readableText(body: string, from: number, to: number, depth: number): { readonly text: string; readonly move: <M extends { readonly start: number }>(mark: M, end: number) => number | undefined } {
  const pieces: Array<{ readonly at: number; readonly start: number; readonly end: number }> = [];
  let text = '';
  let gap = false;
  let start = from;
  for (const line of body.slice(from, to).split('\n')) {
    const own = start + prefixLength(line, depth);
    const end = start + line.length;
    if (body.slice(own, end).trim() === '') gap = text !== '';
    else {
      if (text !== '') text += gap ? '\n\n' : '\n';
      pieces.push({ at: text.length, start: own, end });
      text += body.slice(own, end);
      gap = false;
    }
    start = end + 1;
  }
  const move = (mark: { readonly start: number }, end: number): number | undefined => {
    const piece = pieces.find((candidate) => mark.start >= candidate.start && mark.start < candidate.end);
    if (piece === undefined) return undefined;
    const moved = piece.at + mark.start - piece.start;
    return text.slice(moved, moved + end - mark.start) === body.slice(mark.start, end) ? moved : undefined;
  };
  return { text: text.trimEnd(), move };
}

/** Whether the marks cover the body from the first one to its end, each after the one before: what the API promises, checked before anything is cut by them. */
function fits(messages: readonly QuotedMessage[], length: number): boolean {
  let next = messages[0]?.start ?? -1;
  for (const { start, length: size, textStart } of messages) {
    if (start !== next || size <= 0 || textStart < start || textStart > start + size) return false;
    next = start + size;
  }
  return next === length;
}

/**
 * ADR-0167 §6: the messages an e-mail quotes, oldest first (mail programs write the newest first), each with its words, images, links and tables; and `ownEnd`, where
 * the text of the e-mail itself ends. None, and the whole body, for any other message. Nothing here is HTML: the panel draws the text as text.
 */
export function emailHistoryOf(message: EmailWithHistory): { readonly messages: readonly HistoryMessage[]; readonly ownEnd: number } {
  const { body, email } = message;
  const quoted = email?.quotedMessages ?? [];
  if (email == null || quoted.length === 0 || !fits(quoted, body.length)) return { messages: [], ownEnd: body.length };
  const messages = quoted.map(({ start, length, textStart, depth, author, date }): HistoryMessage => {
    const { text, move } = readableText(body, textStart, start + length, depth);
    const images = email.inlineImages.flatMap((image) => {
      const moved = move(image, image.start + image.length);
      return moved === undefined ? [] : [{ ...image, start: moved }];
    });
    const links = (message.links ?? []).flatMap((link) => {
      const moved = move(link, link.hiddenStart + link.hiddenLength);
      return moved === undefined ? [] : [{ ...link, start: moved, hiddenStart: moved + link.hiddenStart - link.start }];
    });
    const tables = (message.tables ?? []).flatMap((table) => {
      const moved = move(table, table.start + table.length);
      return moved === undefined ? [] : [{ ...table, start: moved }];
    });
    return { start, author: wordsOf(body, author), date: wordsOf(body, date), runs: bodyRuns(text, 0, images, message.attachments, links, tables) };
  });
  return { messages: messages.reverse(), ownEnd: quoted[0]?.start ?? body.length };
}
