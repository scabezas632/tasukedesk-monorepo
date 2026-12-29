import { describe, expect, it } from 'vitest';
import { captionsProblem, readCaptionsFile } from '../article-captions';

const SRT = '1\r\n00:00:01,000 --> 00:00:02,500\r\n¿Qué montó el año pasado?\r\n';
const CUE = { start: 1000, end: 2500, text: '¿Qué montó el año pasado?' };
const utf16 = (text: string, littleEndian: boolean): Uint8Array<ArrayBuffer> => {
  const view = new DataView(new ArrayBuffer(2 * (text.length + 1)));
  [...`\uFEFF${text}`].forEach((char, at) => view.setUint16(2 * at, char.charCodeAt(0), littleEndian));
  return new Uint8Array(view.buffer);
};

describe('the file of subtitles an agent uploads (ADR-0179 §5)', () => {
  it('is read in whatever the program that wrote it writes', async () => {
    const windows = Uint8Array.from(SRT, (char) => char.charCodeAt(0)); // each of these letters is one byte there, with the same number
    for (const bytes of [SRT, `\uFEFF${SRT}`, windows, utf16(SRT, true), utf16(SRT, false)]) expect(await readCaptionsFile(new Blob([bytes]))).toEqual([CUE]);
  });

  it('has no lines when it is something else, or weighs what no subtitles do', async () => {
    expect(await readCaptionsFile(new Blob(['once upon a time']))).toEqual([]);
    expect(await readCaptionsFile(new Blob([SRT, ' '.repeat(2 * 1024 * 1024)]))).toEqual([]);
  });

  it('says what would be refused before it is sent', () => {
    const many = (count: number, text = 'a') => Array.from({ length: count }, () => ({ ...CUE, text }));
    expect([[], many(1200), many(1201), many(1, 'ñ'.repeat(500)), many(1, 'ñ'.repeat(501)), many(1, '😀'.repeat(500)), many(80, 'ñ'.repeat(500)), many(81, 'ñ'.repeat(500))].map(captionsProblem)).toEqual(['UNREADABLE', undefined, 'TOO_MANY', undefined, 'TOO_LONG', undefined, undefined, 'TOO_MUCH']);
  });
});
