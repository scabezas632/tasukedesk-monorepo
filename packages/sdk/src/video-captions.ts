import { ARTICLE_LANGUAGES } from './article-languages.js';
import type { ArticleLanguage } from './article-languages.js';
import { captionMarkup } from './captions.js';
import type { ArticleCaptions, OfferedCaptions } from './generated/models.js';

/** What is used of a `TextTrack`: written here because the SDK also runs where there is no DOM. */
export interface CaptionTrack {
  mode: 'disabled' | 'hidden' | 'showing';
  addCue(cue: object): void;
  removeCue(cue: object): void;
  /** A line begins or ends. */
  addEventListener?(type: 'cuechange', listener: () => void): void;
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
  /** The second the video is at: for whoever draws the lines. */
  readonly now?: () => number;
  readonly changed: () => void;
}

/** All that a video says, in one of its languages: each line with the second it begins at. */
export interface VideoScript {
  readonly language: ArticleLanguage;
  readonly lines: ReadonlyArray<{ readonly start: number; readonly text: string }>;
}

interface OfferedTrack extends OfferedCaptions {
  readonly track: CaptionTrack;
  /** Each line as the browser has it, and as it was written. */
  readonly cues: Array<{ readonly cue: { text: string }; readonly start: number; readonly end: number; text: string }>;
  filled: boolean;
}

type CueConstructor = new (start: number, end: number, text: string) => { text: string };

/**
 * The subtitles of the video of an article (ADR-0179 §5, §6), for whoever draws it. Each language is a track of the `<video>`, so the menu of the browser has them too, also in full screen, and
 * what is chosen in either place is the same. The lines of one are asked for when it is turned on. They begin on only for who reads a language that is not the one they hear.
 *
 * The browser draws them, unless whoever draws the player does it (`draw`), with `lines`.
 */
export class VideoCaptions {
  /** The language of the ones that are on. */
  language: ArticleLanguage | undefined;
  /** What the API answered when the ones asked for did not arrive: they are off again. */
  failure: unknown;
  /** All of it, for who writes it beside the video (`write`), once it arrived. */
  script: VideoScript | undefined;

  private readonly options: VideoCaptionsOptions;
  private element: CaptionedElement | undefined;
  private tracks: readonly OfferedTrack[] = [];
  private readonly arrived = new Map<string, Promise<ArticleCaptions>>();
  /** The person turned some on, or off: from then on nothing else decides. */
  private chosen = false;
  /** The last ones that were on. */
  private last: ArticleLanguage | undefined;
  private drawer: 'BROWSER' | 'PAGE' = 'BROWSER';
  /** The ones that `script` says, or will; none while nobody writes it. */
  private scriptId: string | undefined;
  /** The browser tells every change, also those made here, which by then are known. Its menu is there only where it draws them. */
  private readonly heard = (): void => {
    if (this.drawer === 'PAGE') return;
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
    for (const { track } of this.tracks) {
      track.addEventListener?.('cuechange', () => {
        if (this.drawer === 'PAGE') this.options.changed();
      });
    }
    element.textTracks.addEventListener('change', this.heard);
    this.show();
  }

  /** The languages there are to turn on. */
  get languages(): readonly ArticleLanguage[] {
    const offered = this.options.offered();
    return ARTICLE_LANGUAGES.map(({ language }) => language).filter((language) => offered.some((one) => one.language === language));
  }

  /** What is said now, one line over the other, for the page to draw; nothing while the browser does. */
  get lines(): readonly string[] {
    if (this.drawer === 'BROWSER') return [];
    const now = (this.options.now?.() ?? 0) * 1000;
    const on = this.tracks.find(({ language }) => language === this.language);
    return (on?.cues ?? []).filter(({ start, end, text }) => start <= now && now < end && text !== '').map(({ text }) => text);
  }

  /** The place in `script` of the last line that began. */
  get lineNow(): number | undefined {
    const now = this.options.now?.() ?? 0;
    const begun = this.script?.lines.filter(({ start }) => start <= now).length ?? 0;
    return begun === 0 ? undefined : begun - 1;
  }

  /**
   * Somebody writes all of it beside the video, which may not have been asked for yet: it is in the language of the ones that are on, or else in that of who watches it, in the one it is heard in, or
   * in the one there is. To be called again when they read another language; what is turned on is followed by itself.
   */
  write(): void {
    const offered = this.options.offered();
    const wanted = [this.language, this.options.reads(), this.options.sounds()].flatMap((language) => offered.filter((one) => one.language === language))[0] ?? offered[0];
    if (wanted !== undefined && wanted.id !== this.scriptId) void this.transcribe(wanted);
  }

  /** Who draws the lines from now on. */
  draw(drawer: 'BROWSER' | 'PAGE'): void {
    if (drawer === this.drawer) return;
    this.drawer = drawer;
    this.show();
    this.options.changed();
  }

  /** Off, or on again: the ones that were, those of the language of whoever watches it, or the first ones. */
  toggle(): void {
    const { languages } = this;
    const on = [this.last, this.options.reads()].find((language) => language !== undefined && languages.includes(language)) ?? languages[0];
    this.choose(this.language === undefined ? on : undefined);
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
    const said = on?.cues[line];
    if (on === undefined || said === undefined) return;
    // Taken out and put back: a browser does not draw again what changes in a line while the video is stopped.
    on.track.removeCue(said.cue);
    said.text = text;
    said.cue.text = captionMarkup(text);
    on.track.addCue(said.cue);
    if (this.drawer === 'PAGE') this.options.changed();
  }

  private turn(language: ArticleLanguage | undefined, failure?: unknown): void {
    this.language = language;
    this.last = language ?? this.last;
    this.failure = failure;
    this.show();
    if (this.scriptId !== undefined) this.write();
    this.options.changed();
  }

  private async transcribe({ id, language }: OfferedCaptions): Promise<void> {
    const last = this.scriptId;
    this.scriptId = id;
    try {
      const { cues } = await this.ask(id);
      if (this.scriptId !== id) return;
      this.script = { language, lines: cues.filter(({ text }) => text !== '').map(({ start, text }) => ({ start: start / 1000, text })) };
      this.options.changed();
    } catch {
      // The video is watched just the same, with the lines there were, if any.
      if (this.scriptId === id) this.scriptId = last;
    }
  }

  /** The lines of the ones with this id, asked for once unless they did not arrive. */
  private async ask(id: string): Promise<ArticleCaptions> {
    const asked = this.arrived.get(id) ?? this.options.load(id);
    this.arrived.set(id, asked);
    try {
      return await asked;
    } catch (error) {
      if (this.arrived.get(id) === asked) this.arrived.delete(id);
      throw error;
    }
  }

  private show(): void {
    for (const { language, track } of this.tracks) {
      const mode = language !== this.language ? 'disabled' : this.drawer === 'BROWSER' ? 'showing' : 'hidden';
      if (track.mode !== mode) track.mode = mode;
    }
    const on = this.tracks.find(({ language }) => language === this.language);
    if (on?.filled === false) void this.fill(on);
  }

  private async fill(on: OfferedTrack): Promise<void> {
    try {
      const { cues } = await this.ask(on.id);
      if (on.filled) return;
      on.filled = true;
      const Cue = (globalThis as unknown as { readonly VTTCue: CueConstructor }).VTTCue;
      for (const { start, end, text } of cues) {
        const cue = new Cue(start / 1000, end / 1000, captionMarkup(text));
        on.cues.push({ cue, start, end, text });
        on.track.addCue(cue);
      }
      if (this.drawer === 'PAGE') this.options.changed();
    } catch (error) {
      if (this.language === on.language && this.tracks.includes(on)) this.turn(undefined, error);
    }
  }
}
