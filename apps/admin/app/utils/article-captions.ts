import { parseCaptions } from '@tasuke/sdk';
import type { CaptionCue } from '@tasuke/sdk';

/** The subtitles of the video of an article (ADR-0179 §5): the file an agent uploads. The API judges the rest. */
// The limits of the API, written again: the panel only imports the SDK.
export const MAX_CAPTION_CUES = 1200;
export const MAX_CAPTION_CUE_TEXT = 500;
export const MAX_CAPTIONS_TEXT = 40_000;
/** Far more than the subtitles of half an hour weigh: a video picked by mistake is not read. */
const MAX_CAPTIONS_FILE_BYTES = 2 * 1024 * 1024;

/** Many `.srt` are not in UTF-8: one that does not say what it is in, and is not that, is in what Windows writes in Spanish and in English. */
function decode(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** The lines of a `.vtt` or a `.srt`; none when it is anything else. */
export const readCaptionsFile = async (file: Blob): Promise<CaptionCue[]> => (file.size > MAX_CAPTIONS_FILE_BYTES ? [] : parseCaptions(decode(new Uint8Array(await file.arrayBuffer()))));

/** Why some lines would be refused, known before they travel; the API may still find another reason. */
export function captionsProblem(cues: readonly CaptionCue[]): 'UNREADABLE' | 'TOO_MANY' | 'TOO_LONG' | 'TOO_MUCH' | undefined {
  if (cues.length === 0) return 'UNREADABLE';
  if (cues.length > MAX_CAPTION_CUES) return 'TOO_MANY';
  const lengths = cues.map(({ text }) => [...text].length);
  if (lengths.some((length) => length > MAX_CAPTION_CUE_TEXT)) return 'TOO_LONG';
  return lengths.reduce((sum, length) => sum + length, 0) > MAX_CAPTIONS_TEXT ? 'TOO_MUCH' : undefined;
}
