import { parseCaptions } from '@tasuke/sdk';
import type { ArticleCaptionsHead, ArticleLanguage, CaptionCue, OfferedCaptions, ShownArticleVideo } from '@tasuke/sdk';

/** The subtitles of the video of an article (ADR-0179 §5): the file an agent uploads, and which ones a video has. The API judges the rest. */
// The limits of the API, written again: the panel only imports the SDK.
export const MAX_CAPTION_CUES = 1200;
export const MAX_CAPTION_CUE_TEXT = 500;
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
export function captionsProblem(cues: readonly CaptionCue[]): 'UNREADABLE' | 'TOO_MANY' | 'TOO_LONG' | undefined {
  if (cues.length === 0) return 'UNREADABLE';
  if (cues.length > MAX_CAPTION_CUES) return 'TOO_MANY';
  return cues.some(({ text }) => [...text].length > MAX_CAPTION_CUE_TEXT) ? 'TOO_LONG' : undefined;
}

/** What one language of an article says of its subtitles. */
export interface CaptionedText {
  readonly language: ArticleLanguage;
  readonly captions: ArticleCaptionsHead | null;
}

/** The subtitles a video is previewed with, as whoever reads `reads` finds them (ADR-0179 §6); it is heard in `sounds`. */
export interface VideoSubtitles {
  readonly offered: readonly OfferedCaptions[];
  readonly sounds: ArticleLanguage;
  readonly reads: ArticleLanguage;
}

/** `original` is the language the article was written in, which is the one its video is spoken in. The subtitles of another video are never shown, as the API does. */
export const videoSubtitles = (video: ShownArticleVideo | null, original: CaptionedText, translation?: CaptionedText, reads: ArticleLanguage = original.language): VideoSubtitles => ({
  offered: [original, ...(translation === undefined ? [] : [translation])].flatMap(({ language, captions }) => (video !== null && captions?.videoId === video.id ? [{ language, id: captions.id }] : [])),
  sounds: original.language,
  reads,
});
