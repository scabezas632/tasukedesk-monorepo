import type { CaptionCue } from './generated/models.js';

const TIME = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})`;
/** `00:00:01.000 --> 00:00:03.500`, with the commas of a `.srt` or the points of a `.vtt`, whose positions come after. */
const TIMING = new RegExp(String.raw`^\s?${TIME}\s{0,9}-->\s{0,9}${TIME}(?:\s|$)`);
/** The marks of both formats: who speaks, the styles, the second of a word, and the positions other programs write in a `.srt`. Anything else that has these signs is what the line says. */
const MARKS = /<\/?(?:[bciuv]|font|lang|rt|ruby|s)(?:[.\s][^<>]*)?>|<[\d:.]{1,16}>|\{\\[^{}]*\}/gi;
const IN_WORDS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' };
const NAMED = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp|lrm|rlm));/gi;

/** The character of a number, unless no text has it: a control one, half of another, or none at all. */
const characterOf = (code: number): string | undefined => (code < 32 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff ? undefined : String.fromCodePoint(code));

const wordsOf = (line: string): string =>
  line
    .replaceAll(MARKS, '')
    .replaceAll(NAMED, (whole: string, decimal?: string, hex?: string, name?: string) =>
      name === undefined ? (characterOf(decimal === undefined ? parseInt(hex ?? '', 16) : Number(decimal)) ?? whole) : (IN_WORDS[name.toLowerCase()] ?? whole))
    .trim();

const msOf = ([hours = '0', minutes = '0', seconds = '0', fraction = '0']: readonly (string | undefined)[]): number =>
  ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0'));

/**
 * The lines of a `.vtt` or a `.srt` (ADR-0179 §5), in the order of the video: only their words and their times. One that says or lasts nothing is left out, and what is not a file of subtitles
 * has none. The API judges the rest: how many they are, how long, and whether they go on after the video.
 */
export function parseCaptions(file: string): CaptionCue[] {
  const cues: CaptionCue[] = [];
  let open: { readonly start: number; readonly end: number; readonly words: string[] } | undefined;
  const close = (): void => {
    const text = open?.words.filter((words) => words !== '').join('\n') ?? '';
    if (open !== undefined && open.end > open.start && text !== '') cues.push({ start: open.start, end: open.end, text });
    open = undefined;
  };
  for (const line of file.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const times = TIMING.exec(line);
    if (times !== null) {
      if (/^\d+$/.test(open?.words.at(-1) ?? '')) open?.words.pop(); // without an empty line before it, the number of this one
      close();
      open = { start: msOf(times.slice(1, 5)), end: msOf(times.slice(5, 9)), words: [] };
    } else if (line.trim() === '') close();
    else open?.words.push(wordsOf(line));
  }
  close();
  return cues.sort((a, b) => a.start - b.start);
}

/** What a line says, for what reads marks in it: a `.vtt`, and the `VTTCue` of a browser. */
export const captionMarkup = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const clock = (ms: number): string => {
  const two = (value: number): string => String(Math.floor(value)).padStart(2, '0');
  return `${two(ms / 3_600_000)}:${two((ms / 60_000) % 60)}:${two((ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`;
};

/** A `.vtt` with these lines: to correct or translate them elsewhere. */
export const toWebVtt = (cues: readonly CaptionCue[]): string => ['WEBVTT\n', ...cues.map(({ start, end, text }) => `${clock(start)} --> ${clock(end)}\n${captionMarkup(text)}\n`)].join('\n');
