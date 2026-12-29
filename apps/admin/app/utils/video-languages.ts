import type { ArticleAudioHead, ArticleCaptionsHead, ArticleLanguage, OfferedAudio, OfferedCaptions, ShownArticleVideo } from '@tasuke/sdk';

/** What one language of an article has of its video: its subtitles and, in a translation, its sound (ADR-0179 §5, §6). */
export interface LanguageOfVideo {
  readonly language: ArticleLanguage;
  readonly captions: ArticleCaptionsHead | null;
  readonly audio?: ArticleAudioHead | null;
}

/** The languages a video is previewed with, as whoever reads `reads` finds them (ADR-0179 §6); the video itself is heard in `original`. */
export interface VideoLanguages {
  readonly original: ArticleLanguage;
  readonly audios: readonly OfferedAudio[];
  readonly captions: readonly OfferedCaptions[];
  readonly reads: ArticleLanguage;
}

/** `original` is the language the article was written in, which is the one its video is spoken in. What was made for another video is never offered, as the API does. */
export function videoLanguages(video: ShownArticleVideo | null, original: LanguageOfVideo, translation?: LanguageOfVideo, reads: ArticleLanguage = original.language): VideoLanguages {
  const offered = (made: (one: LanguageOfVideo) => { readonly id: string; readonly videoId: string } | null | undefined) =>
    [original, ...(translation === undefined ? [] : [translation])].flatMap((one) => {
      const head = made(one);
      return video !== null && head?.videoId === video.id ? [{ language: one.language, id: head.id }] : [];
    });
  return { original: original.language, audios: offered(({ audio }) => audio), captions: offered(({ captions }) => captions), reads };
}
