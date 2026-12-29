import { describe, expect, it } from 'vitest';
import { parseCaptions, toWebVtt } from '../captions.js';

const file = (...lines: string[]): string => lines.join('\n');

describe('the subtitles of a file (ADR-0179 §5)', () => {
  it('reads a .vtt: its lines with their times, in milliseconds', () => {
    const vtt = file('WEBVTT - Subir el libro', '', 'intro', '00:00:01.000 --> 00:00:03.500', 'Abre la obra.', 'Entra a Documentos.', '', '01:02:03.004 --> 01:02:05.000 align:start position:10%', 'Listo.');
    expect(parseCaptions(vtt)).toEqual([
      { start: 1000, end: 3500, text: 'Abre la obra.\nEntra a Documentos.' },
      { start: 3_723_004, end: 3_725_000, text: 'Listo.' },
    ]);
  });

  it('reads one whose times have no hours, as a short video has them', () => {
    expect(parseCaptions(file('WEBVTT', '', '00:01.000 --> 00:02.000', 'Hola'))).toEqual([{ start: 1000, end: 2000, text: 'Hola' }]);
  });

  it('reads a .srt, with its numbers and its commas', () => {
    expect(parseCaptions(file('1', '00:00:01,000 --> 00:00:02,500', 'Uno', '', '2', '0:00:03,5 --> 0:00:04,25', '2026', ''))).toEqual([
      { start: 1000, end: 2500, text: 'Uno' },
      { start: 3500, end: 4250, text: '2026' },
    ]);
  });

  it('reads it whatever its lines end with, and with the mark some programs start a file with', () => {
    for (const end of ['\r\n', '\r', '\n']) expect(parseCaptions(`\uFEFFWEBVTT${end}${end}00:01.000 --> 00:02.000${end}Uno${end}dos${end}`)).toEqual([{ start: 1000, end: 2000, text: 'Uno\ndos' }]);
  });

  it('keeps the words alone: no styles, no positions, no notes, nobody who speaks', () => {
    const vtt = file(
      'WEBVTT', 'Kind: captions', '', 'STYLE', '::cue { color: red }', '', 'REGION', 'id:fred', '', 'NOTE', 'Falta revisar', '',
      '00:01.000 --> 00:02.000', '<v.loud Ana>Pulsa <b>Subir</b></v> y <c.yellow>espera</c> <00:01.500><i>un</i> momento', '',
      '00:03.000 --> 00:04.000', String.raw`{\an8}<font color="#fff">Listo</font>`,
    );
    expect(parseCaptions(vtt).map(({ text }) => text)).toEqual(['Pulsa Subir y espera un momento', 'Listo']);
  });

  it('keeps what only looks like a style', () => {
    expect(parseCaptions(file('1', '00:00:01,000 --> 00:00:02,000', 'si a < b y c > d, {uno} & otro'))).toEqual([{ start: 1000, end: 2000, text: 'si a < b y c > d, {uno} & otro' }]);
  });

  it('reads the characters a .vtt writes in words, each once', () => {
    expect(parseCaptions(file('WEBVTT', '', '00:01.000 --> 00:02.000', 'a &lt;b&gt; &amp;lt; c&nbsp;d&lrm;'))).toEqual([{ start: 1000, end: 2000, text: 'a <b> &lt; c d' }]);
  });

  it('reads those a .srt writes with their number, and leaves alone the numbers that are none', () => {
    const srt = file('1', '00:00:01,000 --> 00:00:02,000', '&#39;Uno&#39; &quot;dos&quot; it&apos;s &#x1F600; &#0;&#99999999;&#xD800; &#39 &otra;');
    expect(parseCaptions(srt).map(({ text }) => text)).toEqual([`'Uno' "dos" it's 😀 &#0;&#99999999;&#xD800; &#39 &otra;`]);
  });

  it('reads a .srt without empty lines between its lines: their numbers are not what they say', () => {
    const srt = file('1', '00:00:01,000 --> 00:00:02,000', 'Uno', '2', '00:00:03,000 --> 00:00:04,000', 'Hay', '15', '3', '00:00:05,000 --> 00:00:06,000', '2026', '', '4', '00:00:07,000 --> 00:00:08,000', '2027');
    expect(parseCaptions(srt).map(({ text }) => text)).toEqual(['Uno', 'Hay\n15', '2026', '2027']);
  });

  it('leaves out a line that says nothing or lasts nothing, and puts the others in the order of the video', () => {
    const srt = file('1', '00:00:05,000 --> 00:00:06,000', 'Dos', '', '2', '00:00:01,000 --> 00:00:02,000', 'Uno', '', '3', '00:00:07,000 --> 00:00:07,000', 'Nada', '', '4', '00:00:08,000 --> 00:00:09,000', '<i></i>', '');
    expect(parseCaptions(srt).map(({ text }) => text)).toEqual(['Uno', 'Dos']);
  });

  it('finds nothing in what is not a file of subtitles', () => {
    for (const other of ['', 'WEBVTT', 'Hola --> chau', '<html></html>', '00:00:01,000 -> 00:00:02,000\nUno']) expect(parseCaptions(other)).toEqual([]);
  });

  it('reads a long line of anything at once', () => {
    const started = performance.now();
    parseCaptions(file('WEBVTT', '', '00:01.000 --> 00:02.000', '<v '.repeat(100_000), '', ' '.repeat(100_000), '1'.repeat(100_000), '00:'.repeat(50_000)));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('the .vtt of some subtitles (ADR-0179 §5)', () => {
  it('writes each line with its times', () => {
    expect(toWebVtt([{ start: 1000, end: 3500, text: 'Abre la obra.\nEntra.' }, { start: 3_723_004, end: 3_725_000, text: 'Listo.' }])).toBe(
      file('WEBVTT', '', '00:00:01.000 --> 00:00:03.500', 'Abre la obra.', 'Entra.', '', '01:02:03.004 --> 01:02:05.000', 'Listo.', ''),
    );
  });

  it('is read again as it was, whatever it says', () => {
    const cues = [{ start: 0, end: 900, text: 'a <b>no</b> & c --> d &amp;' }, { start: 900, end: 1200, text: 'NOTE\nSTYLE' }];
    expect(parseCaptions(toWebVtt(cues))).toEqual(cues);
  });
});
