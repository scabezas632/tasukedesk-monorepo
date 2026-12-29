import type { ArticleVideo, ArticleVideoVersion, ArticleVideoVersionQuality } from './generated/models.js';
import { VideoCaptions } from './video-captions.js';
import type { CaptionedElement, VideoCaptionsOptions } from './video-captions.js';

/** What the player uses of a `<video>`: written here because the SDK also runs where there is no DOM. */
export interface VideoElement extends CaptionedElement {
  src: string;
  currentTime: number;
  playbackRate: number;
  readonly paused: boolean;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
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

export interface ArticleVideoPlayerOptions {
  /** Asks the API for the versions of the video, each with an address that works for a while. */
  readonly load: () => Promise<ArticleVideo>;
  /** Something of the player changed: draw it again. */
  readonly changed: () => void;
  /** Its subtitles, where it may have some. */
  readonly captions?: Omit<VideoCaptionsOptions, 'changed'>;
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
 * on whoever draws it gives it its `<video>` (`attach`) while `state` is `READY`, with the controls of the browser, and offers `versions` to `choose` from. «Automática» picks by the connection
 * and takes a lighter version when the video freezes; an address that expired is asked for again. Either way it goes on at the same second. Its subtitles are `captions`.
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
  readonly captions: VideoCaptions;

  private readonly options: ArticleVideoPlayerOptions;
  private element: VideoElement | undefined;
  private duration = 1;
  /** The second it is at. It is the element's once it has opened its version (`placed`), and the one to take it to until then. */
  private position = 0;
  private placed = false;
  /** Whether it plays, or will as soon as it can. */
  private wanted = true;
  private freeze: ReturnType<typeof setTimeout> | undefined;
  /** The second at which another address was asked for. */
  private renewedAt: number | undefined;
  /** What is being asked for: an answer to anything before is late. */
  private turn = 0;

  private readonly listeners: Readonly<Record<string, () => void>> = {
    loadedmetadata: () => {
      if (this.element !== undefined && this.position > 0) this.element.currentTime = this.position;
      this.placed = true;
    },
    timeupdate: () => this.follow(),
    seeking: () => {
      this.follow();
      this.watch(this.freeze !== undefined);
    },
    waiting: () => this.watch(this.freeze === undefined),
    playing: () => this.thaw(),
    pause: () => this.thaw(),
    error: () => void this.renew(),
  };

  constructor(options: ArticleVideoPlayerOptions) {
    this.options = options;
    const none: Omit<VideoCaptionsOptions, 'changed'> = { offered: () => [], load: () => Promise.reject(new TypeError('No subtitles')), reads: () => 'es', sounds: () => 'es' };
    this.captions = new VideoCaptions({ ...(options.captions ?? none), changed: options.changed });
  }

  /** The person wants to watch it, or to try again after a failure, which goes on where it was. */
  async start(): Promise<void> {
    if (this.state === 'LOADING' || this.state === 'READY') return;
    this.state = 'LOADING';
    this.failure = undefined;
    this.wanted = true;
    this.renewedAt = undefined;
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
    if (element === undefined) {
      this.wanted = false;
      return;
    }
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

  /** The person left: all but the quality and the subtitles they chose is as before they asked for it. */
  stop(): void {
    this.turn += 1;
    this.release();
    this.element = undefined;
    this.state = 'IDLE';
    this.failure = undefined;
    this.versions = [];
    this.playing = undefined;
    this.position = 0;
  }

  private chosen(): ArticleVideoVersion | undefined {
    return this.versions.find(({ quality }) => quality === this.choice) ?? automatic(this.versions, this.duration, (this.options.connection ?? ofTheBrowser)());
  }

  private async read(): Promise<void> {
    const turn = ++this.turn;
    try {
      const { versions, duration } = await this.options.load();
      if (turn !== this.turn) return;
      this.versions = [...versions].sort((a, b) => b.width * b.height - a.width * a.height);
      this.duration = duration;
    } catch (error) {
      if (turn === this.turn) this.fail(error);
      return;
    }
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
    element.src = playing.address.url;
    element.playbackRate = speed;
    if (this.wanted) element.play().catch(() => undefined); // a browser may leave that to the person, whose controls are there
  }

  private change(version: ArticleVideoVersion | undefined): void {
    if (this.element !== undefined) this.wanted = !this.element.paused;
    this.playing = version;
    this.open();
    this.options.changed();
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
    if (this.element !== undefined) this.wanted = !this.element.paused;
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
    for (const [type, listener] of Object.entries(this.listeners)) element.removeEventListener(type, listener);
    this.captions.attach(undefined);
    element.pause();
    element.removeAttribute('src');
    element.load();
  }
}
