import { parseArticleMarkdown, toArticlePlainText } from '@tasuke/contracts/article-markdown';
import type { CaptionCue } from './article-captions.js';
import type { FoundWord } from './article-search.js';
import { termsOf } from './article-terms.js';

/** Bounds ADR-0170 does not fix: how much of an article is quoted, in characters, and how much of that may come before the word that is quoted for. */
export const MAX_EXCERPT = 160;
const MAX_LEAD = 40;

/** A piece of what is quoted, in order. `found`: it is a word that was looked for. */
export interface ExcerptPiece {
  readonly text: string;
  readonly found: boolean;
}

export interface Quotable {
  readonly summary: string;
  /** What it says, as it was written; nothing when it was not read. */
  readonly text?: string | undefined;
  /** What it says of what was looked for. */
  readonly words: readonly FoundWord[];
}

/** A word of a line, and which of those looked for it is. */
interface Said {
  readonly start: number;
  readonly end: number;
  readonly is: readonly FoundWord[];
}

/** What a list or a quote puts before its words. */
const MARKER = /^[>\s]*(?:(?:-|\d+\.)\s+)?/;

function* linesOf(text: string): Generator<string> {
  const parsed = parseArticleMarkdown(text);
  if (!parsed.ok) return;
  for (const line of toArticlePlainText(parsed.document).split('\n')) yield line.replace(MARKER, '').replace(/\s+/g, ' ').trimEnd();
}

/** Tells the words of a line that are looked for. One that is there again is not worked out again. */
function readerOf(words: readonly FoundWord[]): Reader {
  const known = new Map<string, readonly FoundWord[]>();
  const whichIs = (word: string): readonly FoundWord[] => {
    const seen = known.get(word);
    if (seen !== undefined) return seen;
    const [term] = termsOf(word);
    const is = term === undefined ? [] : words.filter(({ isIt }) => isIt(term));
    known.set(word, is);
    return is;
  };
  return (line) => [...line.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map(({ 0: word, index }) => ({ start: index, end: index + word.length, is: whichIs(word) }));
}

const isFound = ({ is }: Said): boolean => is.length > 0;

/** Never half of a character that takes two. */
const wholeAt = (line: string, end: number): number => (/[\uD800-\uDBFF]/.test(line.charAt(end - 1)) ? end - 1 : end);

/** What is quoted of a line: all of it when it is short, or as much as there is room for around a word. It is cut between words, unless one alone would take most of it. */
function cutAround(line: string, said: readonly Said[], word: Said | undefined): { readonly from: number; readonly to: number } {
  if (line.length <= MAX_EXCERPT) return { from: 0, to: line.length };
  const earliest = (word?.start ?? 0) - MAX_LEAD;
  const from = earliest <= 0 ? 0 : (said.find(({ start }) => start >= earliest)?.start ?? 0);
  const latest = from + MAX_EXCERPT;
  if (line.length <= latest) return { from, to: line.length };
  const between = said.findLast(({ end }) => end <= latest)?.end ?? 0;
  return { from, to: between - from >= MAX_EXCERPT / 2 ? between : wholeAt(line, latest) };
}

/** That part of the line, with the words that were looked for told apart. */
function piecesOf(line: string, said: readonly Said[], { from, to }: { readonly from: number; readonly to: number }): readonly ExcerptPiece[] {
  const pieces: ExcerptPiece[] = [];
  const add = (text: string, found: boolean): void => {
    const last = pieces.at(-1);
    if (text === '') return;
    if (last?.found === found) pieces[pieces.length - 1] = { text: last.text + text, found };
    else pieces.push({ text, found });
  };
  if (from > 0) add('…', false);
  let at = from;
  for (const { start, end } of said.filter((one) => isFound(one) && one.start >= from && one.end <= to)) {
    add(line.slice(at, start), false);
    add(line.slice(start, end), true);
    at = end;
  }
  add(line.slice(at, to), false);
  if (to < line.length) add('…', false);
  return pieces;
}

const quote = (line: string, said: readonly Said[], word: Said | undefined): readonly ExcerptPiece[] => piecesOf(line, said, cutAround(line, said, word));

/** A line whole, with the words that were looked for told apart. */
export const markedIn = (line: string, words: readonly FoundWord[]): readonly ExcerptPiece[] => piecesOf(line, readerOf(words)(line), { from: 0, to: line.length });

type Reader = (line: string) => readonly Said[];
interface BestLine<T> {
  readonly from: T;
  readonly line: string;
  readonly said: readonly Said[];
}

/** The line that says the most of what was missed, the first of them; nothing when none says any of it. */
function bestOf<T>(lines: Iterable<readonly [line: string, from: T]>, read: Reader, isMissed: (word: FoundWord) => boolean): BestLine<T> | undefined {
  let best: (BestLine<T> & { readonly missed: number; readonly found: number }) | undefined;
  for (const [line, from] of lines) {
    const said = read(line);
    const found = new Set(said.flatMap(({ is }) => is));
    const missed = [...found].filter(isMissed).length;
    if (missed > 0 && (best === undefined || missed > best.missed || (missed === best.missed && found.size > best.found))) best = { from, line, said, missed, found: found.size };
  }
  return best;
}

const quoteBest = ({ line, said }: BestLine<unknown>, isMissed: (word: FoundWord) => boolean): readonly ExcerptPiece[] => quote(line, said, said.find(({ is }) => is.some(isMissed)));

const isOnlyInText = ({ onlyInText }: FoundWord): boolean => onlyInText;

function* writtenLines(text: string): Generator<readonly [string, undefined]> {
  for (const line of linesOf(text)) yield [line, undefined];
}

/**
 * ADR-0170 §8: what a customer reads under the title of an article that a search found, with the words they looked for told apart: its summary, or, when only its text says one of them, the line
 * that says the most of those. Pure: what a customer searches goes no further.
 */
export function excerptOf({ summary, text, words }: Quotable): readonly ExcerptPiece[] {
  const read = readerOf(words);
  const best = text !== undefined && words.some(isOnlyInText) ? bestOf(writtenLines(text), read, isOnlyInText) : undefined;
  if (best !== undefined) return quoteBest(best, isOnlyInText);
  const said = read(summary);
  return quote(summary, said, said.find(isFound));
}

/** When a video says what was looked for. */
export interface SpokenMoment {
  /** Whole seconds from its start. */
  readonly seconds: number;
  /** What it says then. */
  readonly excerpt: readonly ExcerptPiece[];
}

const isUntold = ({ onlyInText, onlySpoken }: FoundWord): boolean => onlyInText || onlySpoken;

/** ADR-0187: the line of its video that says the most of what neither the title of the article nor its summary do, the first of them; `null` when they say it all, or the video says none of it. */
export function momentOf(cues: readonly CaptionCue[], words: readonly FoundWord[]): SpokenMoment | null {
  if (!words.some(isUntold)) return null;
  const best = bestOf(cues.map(({ start, text }) => [text.replace(/\s+/g, ' ').trim(), start] as const), readerOf(words), isUntold);
  return best === undefined ? null : { seconds: Math.floor(best.from / 1000), excerpt: quoteBest(best, isUntold) };
}
