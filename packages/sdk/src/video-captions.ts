import { ARTICLE_LANGUAGES } from './article-languages.js';
import type { ArticleLanguage } from './article-languages.js';
import { captionMarkup } from './captions.js';
import type { ArticleCaptions, OfferedCaptions } from './generated/models.js';

/** What is used of a `TextTrack`: written here because the SDK also runs where there is no DOM. */
export interface CaptionTrack {
  mode: 'disabled' | 'hidden' | 'showing';
  addCue(cue: object): void;
  removeCue(cue: object): void;
}

/** What the subtitles use of a `<video>`. */
export interface CaptionedElement {
  readonly textTracks: { addEventListener(type: 'change', listener: () => void): void; removeEventListener(type: 'change', listener: () => void): void };
  addTextTrack(kind: 'subtitles', label: string, language: string): CaptionTrack;
}

export interface VideoCaptionsOptions {
  /** The ones the video has now, one for each language. */
  readonly offered: () => readonly OfferedCaptions[];
  readonly load: (id: string) => Promise<ArticleCaptions>;
  /** The language of whoever watches it. */
  readonly reads: () => ArticleLanguage;
  /** The language it is heard in. */
  readonly sounds: () => ArticleLanguage;
  readonly changed: () => void;
}

interface OfferedTrack extends OfferedCaptions {
  readonly track: CaptionTrack;
  readonly cues: Array<{ text: string }>;
  filled: boolean;
}

type CueConstructor = new (start: number, end: number, text: string) => { text: string };

/**
 * The subtitles of the video of an article (ADR-0179 §5, §6), for whoever draws it. Each language is a track of the `<video>`, so the menu of the browser has them too, also in full screen, and
 * what is chosen in either place is the same. The lines of one are asked for when it is turned on. They begin on only for who reads a language that is not the one they hear.
 */
export class VideoCaptions {
  /** The language of the ones that are on. */
  language: ArticleLanguage | undefined;
  /** What the API answered when the ones asked for did not arrive: they are off again. */
  failure: unknown;

  private readonly options: VideoCaptionsOptions;
  private element: CaptionedElement | undefined;
  private tracks: readonly OfferedTrack[] = [];
  private readonly arrived = new Map<string, Promise<ArticleCaptions>>();
  /** The person turned some on, or off: from then on nothing else decides. */
  private chosen = false;
  /** The browser tells every change, also those made here, which by then are known. */
  private readonly heard = (): void => {
    const language = this.tracks.find(({ track }) => track.mode === 'showing')?.language;
    if (language !== this.language) this.choose(language);
  };

  constructor(options: VideoCaptionsOptions) {
    this.options = options;
  }

  /** The `<video>` that is drawn now, or that there is none any more. What was on goes on in the next one. */
  attach(element: CaptionedElement | undefined): void {
    this.element?.textTracks.removeEventListener('change', this.heard);
    this.element = element;
    this.tracks = [];
    const offered = this.options.offered();
    if (element === undefined || offered.length === 0) return;
    this.tracks = ARTICLE_LANGUAGES.flatMap(({ language, name }) =>
      offered.filter((one) => one.language === language).map((one) => ({ ...one, track: element.addTextTrack('subtitles', name, language), cues: [], filled: false })),
    );
    element.textTracks.addEventListener('change', this.heard);
    this.show();
  }

  /** `undefined` turns them off. */
  choose(language: ArticleLanguage | undefined): void {
    this.chosen = true;
    this.turn(language);
  }

  /** The video begins, or is read or heard in another language from now on: what is on is decided again, unless the person chose. */
  suit(): void {
    if (this.chosen) return;
    const reads = this.options.reads();
    const language = reads !== this.options.sounds() && this.options.offered().some((one) => one.language === reads) ? reads : undefined;
    if (language !== this.language) this.turn(language);
  }

  /** What a line of a language says from now on, by its place among the ones that arrived: whoever corrects them reads it over the video. */
  correct(language: ArticleLanguage, line: number, text: string): void {
    const on = this.tracks.find((one) => one.language === language);
    const cue = on?.cues[line];
    if (on === undefined || cue === undefined) return;
    // Taken out and put back: a browser does not draw again what changes in a line while the video is stopped.
    on.track.removeCue(cue);
    cue.text = captionMarkup(text);
    on.track.addCue(cue);
  }

  private turn(language: ArticleLanguage | undefined, failure?: unknown): void {
    this.language = language;
    this.failure = failure;
    this.show();
    this.options.changed();
  }

  private show(): void {
    for (const { language, track } of this.tracks) {
      const mode = language === this.language ? 'showing' : 'disabled';
      if (track.mode !== mode) track.mode = mode;
    }
    const on = this.tracks.find(({ language }) => language === this.language);
    if (on?.filled === false) void this.fill(on);
  }

  private async fill(on: OfferedTrack): Promise<void> {
    const asked = this.arrived.get(on.id) ?? this.options.load(on.id);
    this.arrived.set(on.id, asked);
    try {
      const { cues } = await asked;
      if (on.filled) return;
      on.filled = true;
      const Cue = (globalThis as unknown as { readonly VTTCue: CueConstructor }).VTTCue;
      for (const { start, end, text } of cues) {
        const cue = new Cue(start / 1000, end / 1000, captionMarkup(text));
        on.cues.push(cue);
        on.track.addCue(cue);
      }
    } catch (error) {
      if (this.arrived.get(on.id) === asked) this.arrived.delete(on.id);
      if (this.language === on.language && this.tracks.includes(on)) this.turn(undefined, error);
    }
  }
}
