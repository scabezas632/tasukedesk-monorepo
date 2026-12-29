import { ARTICLE_LANGUAGES } from './article-languages.js';
import type { ArticleLanguage } from './article-languages.js';
import type { ArticleCaptions, ArticleVideo, ArticleVideoVersion, ArticleVideoVersionQuality, OfferedAudio, OfferedCaptions } from './generated/models.js';
import { VideoCaptions } from './video-captions.js';
import type { CaptionedElement } from './video-captions.js';
import { VIDEO_SPEEDS, VideoControls } from './video-controls.js';
import type { ControlledElement, VideoMenu } from './video-controls.js';

/** What the player uses of a `<video>`: written here because the SDK also runs where there is no DOM. */
export interface VideoElement extends CaptionedElement, ControlledElement {
  src: string;
  currentTime: number;
  /** Not a number until it is known. */
  readonly duration: number;
  playbackRate: number;
  readonly paused: boolean;
  /** Why it can not go on, when it can not. */
  readonly error: unknown;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
}

/** One thing to choose in the menu of the gear: whoever draws it gives it its words. */
export type VideoOption = { readonly chosen: boolean; readonly choose: () => void } & (
  | { readonly kind: 'AUTOMATIC'; /** The one it plays, while it is chosen. */ readonly playing: ArticleVideoVersion | undefined }
  | { readonly kind: 'QUALITY'; readonly version: ArticleVideoVersion }
  | { readonly kind: 'NONE' }
  | { readonly kind: 'LANGUAGE'; readonly language: ArticleLanguage }
  | { readonly kind: 'SPEED'; readonly speed: number }
);
export interface VideoChoice {
  readonly menu: Exclude<VideoMenu, 'MAIN'>;
  readonly options: readonly VideoOption[];
}

/** What a browser says of its connection (`navigator.connection`), when it says something. */
export interface ConnectionHint {
  /** Megabits per second. */
  readonly downlink?: number;
  /** The person asked their browser to spend less. */
  readonly saveData?: boolean;
}

/** `AUTO` is «Automática»; anything else, the quality the person chose. */
export type ArticleVideoChoice = 'AUTO' | ArticleVideoVersionQuality;

/** The languages of a video, as they are now (ADR-0179 §6). */
export interface ArticleVideoLanguages {
  /** The one of whoever watches it. */
  readonly reads: () => ArticleLanguage;
  /** The one the video itself is heard in. */
  readonly original: () => ArticleLanguage;
  /** The others it may be heard in: each is another whole video, with the same picture. */
  readonly audios: () => readonly OfferedAudio[];
  /** Its subtitles, one for each language. */
  readonly captions: () => readonly OfferedCaptions[];
  readonly loadCaptions: (id: string) => Promise<ArticleCaptions>;
}

export interface ArticleVideoPlayerOptions {
  /** Asks the API for the versions of the video, each with an address that works for a while; `audioId`: heard in the language of that audio, instead of its own. */
  readonly load: (audioId: string | undefined) => Promise<ArticleVideo>;
  /** Something of the player changed: draw it again. */
  readonly changed: () => void;
  /** Where it may be heard or read in more than one. */
  readonly languages?: ArticleVideoLanguages;
  /** What is known of the connection; the browser's word when it is left out. */
  readonly connection?: () => ConnectionHint | undefined;
}

/** How much faster than the video the connection must be: a video is not as heavy in all its seconds. */
const MARGIN = 1.5;
const FROZEN_MS = 3000;
/** An address that fails twice without having played this far is not an address that expired. */
const PROGRESS_SECONDS = 5;

const ofTheBrowser = (): ConnectionHint | undefined => (globalThis as { readonly navigator?: { readonly connection?: ConnectionHint } }).navigator?.connection;

/** How a version is called: by its shorter side, which is less than its quality when the original was smaller. */
export const articleVideoLabel = ({ width, height }: Pick<ArticleVideoVersion, 'width' | 'height'>): string => `${Math.min(width, height)}p`;

/** What «Automática» starts with, of versions that go from the best to the lightest: the best that fits the connection, and the one in the middle when nothing is known of it. */
function automatic(versions: readonly ArticleVideoVersion[], duration: number, connection: ConnectionHint | undefined): ArticleVideoVersion | undefined {
  const lightest = versions.at(-1);
  if (connection?.saveData === true) return lightest;
  const downlink = connection?.downlink;
  if (downlink === undefined) return versions[Math.floor((versions.length - 1) / 2)];
  return versions.find(({ size }) => (size * 8 * MARGIN) / duration <= downlink * 1_000_000) ?? lightest;
}

/**
 * A video of an article (ADR-0170 §1), for whoever draws it: the widget, the panel, or a page of a product. Nothing of it is requested until `start`, which is what pressing it does. From then
 * on whoever draws it gives it its `<video>` (`attach`) while `state` is `READY`, with the controls of the browser or with those of its own (`controls`), and offers `versions` to `choose` from.
 * «Automática» picks by the connection and takes a lighter version when the video freezes; an address that expired is asked for again. Either way it goes on at the same second. Its subtitles are
 * `captions`.
 *
 * It begins in the language of whoever watches it, where it is heard in that one; `chooseAudio` changes it. `suit` is for when the languages are others, or who reads.
 */
export class ArticleVideoPlayer {
  /** `IDLE` until the person asks for it; `FAILED` until they ask again (`start`). */
  state: 'IDLE' | 'LOADING' | 'READY' | 'FAILED' = 'IDLE';
  /** What the API answered when it is what failed. */
  failure: unknown;
  /** From the best to the lightest. */
  versions: readonly ArticleVideoVersion[] = [];
  choice: ArticleVideoChoice = 'AUTO';
  /** The version that plays. */
  playing: ArticleVideoVersion | undefined;
  /** The language it is heard in, or will be as soon as it arrives; none until it is asked for. */
  audio: ArticleLanguage | undefined;
  /** What the API answered when the sound that was asked for did not arrive: it goes on with the one it had. */
  audioFailure: unknown;
  readonly captions: VideoCaptions;
  readonly controls: VideoControls;

  private readonly options: ArticleVideoPlayerOptions;
  private readonly languages: ArticleVideoLanguages;
  private element: VideoElement | undefined;
  private duration = 1;
  /** The second it is at. It is the element's once it has opened its version (`placed`), and the one to take it to until then. */
  private position = 0;
  private placed = false;
  /** Whether it plays, or will as soon as it can. */
  private wanted = true;
  /** It has nothing to go on with, for now. */
  private stalled = false;
  private rate = 1;
  private freeze: ReturnType<typeof setTimeout> | undefined;
  /** The second at which another address was asked for. */
  private renewedAt: number | undefined;
  /** What is being asked for: an answer to anything before is late. */
  private turn = 0;
  /** The person chose the language it is heard in. */
  private hears = false;
  /** The audio that plays and the last one asked for; none is the sound of the video itself. */
  private audioId: string | undefined;
  private askedId: string | undefined;
  /** What plays can not go on until what was asked for arrives. */
  private renewing = false;

  private readonly listeners: Readonly<Record<string, () => void>> = {
    loadedmetadata: () => {
      if (this.element !== undefined && this.position > 0) this.element.currentTime = this.position;
      this.placed = true;
      this.told();
    },
    timeupdate: () => {
      this.follow();
      this.told();
    },
    seeking: () => {
      this.follow();
      this.watch(this.freeze !== undefined);
    },
    waiting: () => {
      this.watch(this.freeze === undefined);
      this.stalled = true;
      this.told();
    },
    playing: () => {
      this.thaw();
      this.stalled = false;
      this.told();
    },
    play: () => {
      this.wanted = true;
      this.told();
    },
    pause: () => {
      this.thaw();
      if (!this.failing) this.wanted = false;
      this.told();
    },
    error: () => void this.renew(),
  };

  constructor(options: ArticleVideoPlayerOptions) {
    this.options = options;
    this.languages = options.languages ?? { reads: () => 'es', original: () => 'es', audios: () => [], captions: () => [], loadCaptions: () => Promise.reject(new TypeError('No subtitles')) };
    const { reads, captions, loadCaptions } = this.languages;
    this.captions = new VideoCaptions({ offered: captions, load: loadCaptions, reads, sounds: () => this.heard(), now: () => this.time, changed: options.changed });
    this.controls = new VideoControls(this, options.changed);
  }

  /** The second it is at, or will be at as soon as it opens. */
  get time(): number {
    return this.placed && this.element !== undefined ? this.element.currentTime : this.position;
  }

  /** How long it is, in seconds. */
  get length(): number {
    const known = this.element?.duration ?? Number.NaN;
    return Number.isFinite(known) && known > 0 ? known : this.duration;
  }

  /** The person stopped it, or it ended. */
  get paused(): boolean {
    return !this.wanted;
  }

  /** It should be playing, and waits for more of it to arrive. */
  get waiting(): boolean {
    return this.wanted && this.stalled;
  }

  /** The lists of the gear (ADR-0179 §6): only those where this video has something to choose. */
  get choices(): readonly VideoChoice[] {
    const { captions, choice, speed } = this;
    const languages = (offered: readonly ArticleLanguage[], on: ArticleLanguage | undefined, choose: (language: ArticleLanguage) => void) =>
      offered.map((language) => ({ kind: 'LANGUAGE' as const, language, chosen: language === on, choose: () => choose(language) }));
    const automatic: VideoOption = { kind: 'AUTOMATIC', playing: choice === 'AUTO' ? this.playing : undefined, chosen: choice === 'AUTO', choose: () => this.choose('AUTO') };
    const none: VideoOption = { kind: 'NONE', chosen: captions.language === undefined, choose: () => captions.choose(undefined) };
    const all: ReadonlyArray<VideoChoice & { readonly has: boolean }> = [
      { menu: 'QUALITY', has: this.versions.length > 1, options: [automatic, ...this.versions.map((version) => ({ kind: 'QUALITY' as const, version, chosen: choice === version.quality, choose: () => this.choose(version.quality) }))] },
      { menu: 'SUBTITLES', has: captions.languages.length > 0, options: [none, ...languages(captions.languages, captions.language, (language) => captions.choose(language))] },
      { menu: 'AUDIO', has: this.audios.length > 1, options: languages(this.audios, this.audio, (language) => this.chooseAudio(language)) },
      { menu: 'SPEED', has: true, options: VIDEO_SPEEDS.map((one) => ({ kind: 'SPEED' as const, speed: one, chosen: one === speed, choose: () => this.setSpeed(one) })) },
    ];
    return all.filter(({ has }) => has);
  }

  get speed(): number {
    return this.element?.playbackRate ?? this.rate;
  }

  setSpeed(speed: number): void {
    this.rate = speed;
    if (this.element !== undefined) this.element.playbackRate = speed;
    this.options.changed();
  }

  /** Stops it, or goes on; while it opens, that is how it will be. */
  toggle(): void {
    const { element } = this;
    this.wanted = !this.wanted;
    if (this.wanted) element?.play().catch(() => this.refused(element));
    else element?.pause();
    this.options.changed();
  }

  seek(seconds: number): void {
    this.position = Math.min(this.length, Math.max(0, seconds));
    if (this.placed && this.element !== undefined) this.element.currentTime = this.position;
    this.controls.wake();
    this.options.changed();
  }

  /** The person pressed a moment of it: it plays from there, and is asked for when it had not been. */
  async playFrom(seconds: number): Promise<void> {
    if (this.state !== 'READY') {
      this.position = seconds;
      return this.start();
    }
    this.seek(seconds);
    if (this.paused) this.toggle();
  }

  /** The person wants to watch it, or to try again after a failure, which goes on where it was. */
  async start(): Promise<void> {
    if (this.state === 'LOADING' || this.state === 'READY') return;
    this.state = 'LOADING';
    this.failure = undefined;
    this.wanted = true;
    this.renewedAt = undefined;
    this.audio = this.suitable();
    this.options.changed();
    await this.read();
  }

  /**
   * The `<video>` drawn for it, or that there is none any more: one drawn later waits, stopped, at the same second. The same one again changes nothing. A function of its own, to give as it is to
   * what calls back with an element.
   */
  readonly attach = (element: VideoElement | undefined): void => {
    if (element === this.element) return;
    this.release();
    this.element = element;
    this.controls.follow(element);
    if (element === undefined) {
      this.wanted = false;
      return;
    }
    element.playbackRate = this.rate;
    for (const [type, listener] of Object.entries(this.listeners)) element.addEventListener(type, listener);
    this.captions.attach(element);
    this.open();
  };

  choose(choice: ArticleVideoChoice): void {
    if (choice === this.choice) return;
    this.choice = choice;
    const version = this.chosen();
    if (version === this.playing) this.options.changed();
    else this.change(version);
  }

  /** The languages it may be heard in, its own included. */
  get audios(): readonly ArticleLanguage[] {
    return ARTICLE_LANGUAGES.map(({ language }) => language).filter((language) => this.hearable(language));
  }

  /** The language to hear it in. What plays goes on until the other sound arrives. */
  chooseAudio(language: ArticleLanguage): void {
    this.hears = true;
    if (language !== this.audio) this.hear(language);
  }

  /** Who watches it reads another language from now on, or there are other sounds or subtitles: which ones it has is decided again, but for what the person chose. */
  suit(): void {
    if (this.state === 'IDLE' || this.state === 'FAILED') return; // `start` decides it
    const language = this.suitable();
    if (this.audioOf(language) !== this.askedId) return this.hear(language);
    this.audio = language;
    this.captions.suit();
  }

  /** The person left: all but the quality and the languages they chose is as before they asked for it. */
  stop(): void {
    this.turn += 1;
    this.release();
    this.element = undefined;
    this.controls.follow(undefined);
    this.audioId = undefined;
    this.audioFailure = undefined;
    this.renewing = false;
    this.state = 'IDLE';
    this.failure = undefined;
    this.versions = [];
    this.playing = undefined;
    this.position = 0;
  }

  private chosen(): ArticleVideoVersion | undefined {
    return this.versions.find(({ quality }) => quality === this.choice) ?? automatic(this.versions, this.duration, (this.options.connection ?? ofTheBrowser)());
  }

  private audioOf(language: ArticleLanguage | undefined): string | undefined {
    return this.languages.audios().find((one) => one.language === language)?.id;
  }

  /** The language of the sound that plays. */
  private heard(): ArticleLanguage {
    return this.languages.audios().find(({ id }) => id === this.audioId)?.language ?? this.languages.original();
  }

  /** What the person chose, while it is there; or their language, where it is heard in it. */
  private suitable(): ArticleLanguage {
    const { reads, original } = this.languages;
    if (this.hears && this.audio !== undefined && this.hearable(this.audio)) return this.audio;
    return this.hearable(reads()) ? reads() : original();
  }

  private hearable(language: ArticleLanguage): boolean {
    return language === this.languages.original() || this.audioOf(language) !== undefined;
  }

  private hear(language: ArticleLanguage): void {
    this.audio = language;
    this.audioFailure = undefined;
    const plays = this.state === 'READY' && !this.renewing;
    if (plays && this.audioOf(language) === this.audioId) this.settle();
    else if (this.state === 'LOADING' || this.state === 'READY') void this.read(plays ? (error) => this.settle(error) : undefined);
    this.options.changed();
  }

  /** Stays with the sound that plays: nobody waits for another any more. */
  private settle(failure?: unknown): void {
    this.turn += 1;
    this.askedId = this.audioId;
    this.audio = this.heard();
    this.audioFailure = failure;
    this.captions.suit();
    this.options.changed();
  }

  /** `otherwise`: what happens when it does not arrive. */
  private async read(otherwise = (error: unknown): void => this.fail(error)): Promise<void> {
    const turn = ++this.turn;
    const audioId = this.audioOf(this.audio);
    this.askedId = audioId;
    try {
      const { versions, duration } = await this.options.load(audioId);
      if (turn !== this.turn) return;
      this.versions = [...versions].sort((a, b) => b.width * b.height - a.width * a.height);
      this.duration = duration;
    } catch (error) {
      if (turn === this.turn) otherwise(error);
      return;
    }
    if (this.state === 'READY') this.mark();
    if (audioId !== this.audioId) this.renewedAt = undefined;
    this.audioId = audioId;
    this.renewing = false;
    const last = this.playing?.quality;
    this.playing = this.versions.find(({ quality }) => quality === last) ?? this.chosen();
    this.state = 'READY';
    this.captions.suit();
    this.open();
    this.options.changed();
  }

  private fail(failure?: unknown): void {
    this.state = 'FAILED';
    this.failure = failure;
    this.options.changed();
  }

  /** Opens the version in the element, which forgets its second and its speed with each address it is given. */
  private open(): void {
    const { element, playing } = this;
    this.thaw();
    if (element === undefined || playing === undefined) return;
    const speed = element.playbackRate;
    this.placed = false;
    this.stalled = true;
    element.src = playing.address.url;
    element.playbackRate = speed;
    if (this.wanted) element.play().catch(() => this.refused(element));
  }

  private change(version: ArticleVideoVersion | undefined): void {
    this.mark();
    this.playing = version;
    this.open();
    this.options.changed();
  }

  /** A browser may leave to the person to begin, whose controls are there. */
  private refused(element: VideoElement): void {
    if (element !== this.element || !element.paused || this.failing) return;
    this.wanted = false;
    this.told();
  }

  /** What only its own controls show changed: the browser draws its own. */
  private told(): void {
    if (this.controls.used) this.options.changed();
  }

  /** The element says that it can not go on. The browser stops it then, sooner or later than it says so, which is not the person stopping it. */
  private get failing(): boolean {
    return (this.element?.error ?? null) !== null;
  }

  /** Where it is, and whether it plays: what opens next goes on like that. An element that failed may no longer say either: it stays with what was known. */
  private mark(): void {
    if (this.renewing) return;
    if (this.element !== undefined) this.wanted = !this.element.paused;
    this.follow();
  }

  private follow(): void {
    if (this.placed && this.element !== undefined) this.position = this.element.currentTime;
  }

  /** Counts from now, when `counting`, how long it has been frozen. */
  private watch(counting: boolean): void {
    if (!counting) return;
    this.thaw();
    this.freeze = setTimeout(() => {
      this.freeze = undefined;
      const lighter = this.playing === undefined ? undefined : this.versions[this.versions.indexOf(this.playing) + 1];
      if (this.choice === 'AUTO' && lighter !== undefined) this.change(lighter);
    }, FROZEN_MS);
  }

  private thaw(): void {
    clearTimeout(this.freeze);
    this.freeze = undefined;
  }

  /** The element could not go on: its address may have expired, so another is asked for, once. */
  private async renew(): Promise<void> {
    this.thaw();
    this.renewing = true;
    if (this.renewedAt !== undefined && Math.abs(this.position - this.renewedAt) < PROGRESS_SECONDS) return this.fail();
    this.renewedAt = this.position;
    await this.read();
  }

  /** The element stops asking the store for more. */
  private release(): void {
    const { element } = this;
    this.thaw();
    this.placed = false;
    if (element === undefined) return;
    this.rate = element.playbackRate;
    for (const [type, listener] of Object.entries(this.listeners)) element.removeEventListener(type, listener);
    this.captions.attach(undefined);
    element.pause();
    element.removeAttribute('src');
    element.load();
  }
}
