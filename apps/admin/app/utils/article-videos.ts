import type { ArticleVideoVersion, ArticleVideoVersionQuality, ShownArticleVideo, StartArticleVideoRequest, TemporaryAddress } from '@tasuke/sdk';
import type { ArticleOutcome } from './articles';

/**
 * A video on its way to an article (ADR-0170 §1): this browser converts it into the versions the customers watch, and only those are sent, straight to where the installation keeps them. What
 * reads and writes the video itself is `article-video-converter.ts`, which loads its library only when a video is chosen.
 */

// The limit of the API, written again: the panel only imports the SDK.
export const MAX_ARTICLE_VIDEO_SECONDS = 30 * 60;
/** From here on the editor suggests to divide it: few people watch more. */
export const LONG_ARTICLE_VIDEO_SECONDS = 6 * 60;

/** From the best to the lightest: the most its longer and its shorter side measure, whichever way it was filmed. */
const QUALITIES: ReadonlyArray<readonly [quality: ArticleVideoVersionQuality, longer: number, shorter: number]> = [
  ['1080p', 1920, 1080],
  ['720p', 1280, 720],
  ['480p', 854, 480],
];
/** The bits of a second of each. */
export const VIDEO_BITRATES: Readonly<Record<ArticleVideoVersionQuality, number>> = { '1080p': 5_000_000, '720p': 2_500_000, '480p': 1_200_000 };

export type PlannedVersion = Readonly<Pick<ArticleVideoVersion, 'quality' | 'width' | 'height'>>;

/** The nearest even number, which is what H.264 takes, without going over. */
const even = (side: number, most: number): number => Math.max(2, Math.min(Math.round(side / 2), Math.floor(most / 2)) * 2);

/** What a video is converted to. The original is never enlarged; two qualities it would measure the same in are one, the lighter. */
export function articleVideoVersions({ width, height }: { readonly width: number; readonly height: number }): PlannedVersion[] {
  const planned = QUALITIES.map(([quality, longer, shorter]): PlannedVersion => {
    const scale = Math.min(1, longer / Math.max(width, height), shorter / Math.min(width, height));
    return { quality, width: even(width * scale, width), height: even(height * scale, height) };
  });
  return planned.filter((version, index) => planned[index + 1]?.width !== version.width || planned[index + 1]?.height !== version.height);
}

/** The seconds where its cover is looked for (ADR-0179 §3): the first ones, or halfway through one of a second. */
export function coverTimes(duration: number): number[] {
  const seconds = Array.from({ length: 10 }, (_, index) => index + 1).filter((second) => second < duration);
  return seconds.length === 0 ? [duration / 2] : seconds;
}

/** What its cover measures: never more than what shows it, never enlarged. */
export function coverSize({ width, height }: { readonly width: number; readonly height: number }): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, 1280 / Math.max(width, height), 720 / Math.min(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** How bright its points are at least, of 255 and on average, for a picture to be worth a cover: many videos start in black. */
const COVER_LIGHT = 24;
/** Whether a picture, as the canvas gives its points (red, green, blue and alpha), hardly shows anything. */
export function isDarkPicture(points: Uint8ClampedArray): boolean {
  let light = 0;
  for (let at = 0; at < points.length; at += 4) light += Math.max(points[at] ?? 0, points[at + 1] ?? 0, points[at + 2] ?? 0);
  return light / (points.length / 4) < COVER_LIGHT;
}

/** Whether a file is a video, by what the system says of it; many know no type for an MKV. */
export const isVideoFile = ({ name, type }: File): boolean => type.startsWith('video/') || /\.mkv$/i.test(name);

/** `1:30`: minutes and seconds. */
export const formatVideoLength = (seconds: number): string => `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;

/** Why a video did not get to the article, with a code that has its words in `errors`. */
export class VideoRefusal extends Error {
  constructor(
    readonly code: string,
    /** How many seconds too many it lasts, where that is why. */
    readonly over?: number,
  ) {
    super(code);
  }
}

/** The video the agent chose, or one the article has with the sound they chose (ADR-0179 §6), open in their browser. */
export interface VideoOriginal {
  /** In seconds. */
  readonly duration: number;
  /** What it is converted to. */
  readonly versions: readonly PlannedVersion[];
  /** Writes one version; `progress` goes from 0 to 1. */
  readonly convert: (version: PlannedVersion, options: { readonly progress: (part: number) => void; readonly signal: AbortSignal }) => Promise<File>;
  /** A picture of its first seconds that shows something, for its cover (ADR-0179 §3); nothing when they are all in black. */
  readonly cover: () => Promise<File | undefined>;
  /** Forgets it and deletes what was written. */
  readonly close: () => Promise<void>;
}

export interface SendOptions {
  /** The bytes that left so far. */
  readonly progress: (sent: number) => void;
  readonly signal: AbortSignal;
}

/** Sends a version to the address the API gave for it, which says how. One the store already has is there: what was lost was its answer. */
export function sendVideoVersion({ method, url, headers }: TemporaryAddress, version: Blob, { progress, signal }: SendOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest(); // `fetch` does not say how much it sent
    const fail = (): void => reject(new VideoRefusal('VIDEO_UPLOAD_FAILED'));
    request.open(method, url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = ({ loaded }) => progress(loaded);
    request.onload = () => ((request.status >= 200 && request.status < 300) || request.status === 412 ? resolve() : fail());
    request.onerror = fail;
    request.onabort = fail;
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.send(version);
  });
}

export interface ArticleVideoDeps {
  readonly open: (file: File) => Promise<VideoOriginal>;
  readonly start: (video: StartArticleVideoRequest) => Promise<ArticleOutcome<{ readonly id: string }>>;
  readonly address: (videoId: string, quality: ArticleVideoVersionQuality) => Promise<ArticleOutcome<TemporaryAddress>>;
  readonly send: (address: TemporaryAddress, version: Blob, options: SendOptions) => Promise<void>;
  readonly complete: (videoId: string) => Promise<ArticleOutcome>;
  /** Keeps its cover, as an image of the articles. */
  readonly cover: (picture: File) => Promise<ArticleOutcome<{ readonly id: string }>>;
}

export interface ArticleVideoState {
  readonly step: 'OPENING' | 'CONVERTING' | 'UPLOADING' | 'FAILED';
  /** Of this step, from 0 to 1. */
  readonly progress: number;
  /** In whole seconds, once it is known. */
  readonly duration?: number;
  /** The code of why it failed. */
  readonly failure?: string;
  /** How many seconds too many it lasts, when that is why. */
  readonly over?: number;
}

/** Trying again would end the same way: it is the file, or this browser. */
const HOPELESS: ReadonlySet<string> = new Set(['VIDEO_UNREADABLE', 'VIDEO_TOO_LONG', 'VIDEO_NOT_CONVERTIBLE', 'VIDEO_SOUND_NOT_CONVERTIBLE', 'AUDIO_UNREADABLE', 'AUDIO_TOO_LONG', 'AUDIO_NOT_CONVERTIBLE']);
export const canRetryVideo = ({ step, failure }: ArticleVideoState): boolean => step === 'FAILED' && failure !== undefined && !HOPELESS.has(failure);

function accepted<T extends object>(outcome: ArticleOutcome<T>): T {
  if (!outcome.ok) throw new VideoRefusal(outcome.code);
  return outcome;
}

/**
 * One video, from the file the agent chose to one an article may show, with its cover. All its versions are converted before any is sent, so a browser that cannot do it sends nothing. A cover
 * that could not be taken or kept holds nothing up: the video is shown without it. After a failure `run` goes on where it was; `cancel` leaves nothing behind, and whoever gives up on one that failed calls it too.
 */
export class ArticleVideoJob {
  private original: VideoOriginal | undefined;
  private versions: readonly PlannedVersion[] = [];
  private cover: File | undefined;
  private readonly converted = new Map<ArticleVideoVersionQuality, File>();
  private videoId: string | undefined;
  private readonly sent = new Set<ArticleVideoVersionQuality>();
  private readonly stop = new AbortController();
  private state: ArticleVideoState = { step: 'OPENING', progress: 0 };

  constructor(
    private readonly file: File,
    private readonly deps: ArticleVideoDeps,
    private readonly changed: (state: ArticleVideoState) => void,
  ) {}

  /** The video once an article may show it; nothing when it failed, which `changed` says, or when it was cancelled. */
  async run(): Promise<ShownArticleVideo | undefined> {
    try {
      const video = await this.go();
      await this.close();
      return video;
    } catch (error) {
      if (this.stop.signal.aborted) return undefined;
      this.say('FAILED', 0, error instanceof VideoRefusal ? error : new VideoRefusal('VIDEO_CONVERSION_FAILED'));
      return undefined;
    }
  }

  cancel(): void {
    if (this.stop.signal.aborted) return;
    this.stop.abort();
    void this.close();
  }

  private async go(): Promise<ShownArticleVideo> {
    const original = this.original ?? (await this.open());
    if (this.duration(original) > MAX_ARTICLE_VIDEO_SECONDS) throw new VideoRefusal('VIDEO_TOO_LONG');
    await this.convert(original);
    this.uploading();
    const videoId = (this.videoId ??= await this.start(original));
    for (const { quality } of this.versions) if (!this.sent.has(quality)) await this.send(videoId, quality);
    await this.complete(videoId);
    return { id: videoId, duration: this.duration(original), coverId: await this.keepCover() };
  }

  private duration({ duration }: VideoOriginal): number {
    return Math.max(1, Math.round(duration));
  }

  private async open(): Promise<VideoOriginal> {
    this.say('OPENING');
    const original = await this.deps.open(this.file);
    this.original = original;
    if (this.stop.signal.aborted) await this.close();
    this.going();
    this.versions = original.versions;
    if (this.duration(original) <= MAX_ARTICLE_VIDEO_SECONDS) this.cover = await original.cover().catch(() => undefined);
    this.going();
    return original;
  }

  private async keepCover(): Promise<string | null> {
    if (this.cover === undefined) return null;
    const outcome = await this.deps.cover(this.cover).catch(() => undefined);
    this.going();
    return outcome?.ok === true ? outcome.id : null;
  }

  private async convert(original: VideoOriginal): Promise<void> {
    // A larger picture takes longer: each version counts for what it measures.
    const whole = this.versions.reduce((sum, { width, height }) => sum + width * height, 0);
    let done = 0;
    for (const version of this.versions) {
      const share = version.width * version.height;
      const progress = (part: number): void => this.say('CONVERTING', (done + share * Math.min(part, 1)) / whole);
      if (!this.converted.has(version.quality)) {
        progress(0);
        const file = await original.convert(version, { progress, signal: this.stop.signal });
        this.going();
        this.converted.set(version.quality, file);
        progress(1);
      }
      done += share;
    }
  }

  private weight(quality: ArticleVideoVersionQuality): number {
    return this.converted.get(quality)?.size ?? 0;
  }

  /** With `more` bytes of the version that is leaving. */
  private uploading(more = 0): void {
    const sum = (of: Iterable<ArticleVideoVersionQuality>): number => [...of].reduce((total, each) => total + this.weight(each), 0);
    this.say('UPLOADING', (sum(this.sent) + more) / sum(this.converted.keys()));
  }

  private async start(original: VideoOriginal): Promise<string> {
    const versions = this.versions.map(({ quality, width, height }) => ({ quality, width, height, size: this.weight(quality) }));
    const { id } = accepted(await this.deps.start({ duration: this.duration(original), versions }));
    this.going();
    return id;
  }

  private async send(videoId: string, quality: ArticleVideoVersionQuality): Promise<void> {
    this.uploading();
    const address = this.known(await this.deps.address(videoId, quality));
    this.going();
    const progress = (sent: number): void => this.uploading(Math.min(sent, this.weight(quality))); // what is sent carries some bytes more
    await this.deps.send(address, this.converted.get(quality) as File, { progress, signal: this.stop.signal });
    this.going();
    this.sent.add(quality);
    this.uploading();
  }

  private async complete(videoId: string): Promise<void> {
    const outcome = await this.deps.complete(videoId);
    this.going();
    if (!outcome.ok && outcome.code === 'ARTICLE_VIDEO_INCOMPLETE') this.sent.clear();
    this.known(outcome);
  }

  /** What the API answers of a video it was told of. One left unfinished too long is gone from there: trying again announces another. */
  private known<T extends object>(outcome: ArticleOutcome<T>): T {
    if (!outcome.ok && outcome.code === 'ARTICLE_VIDEO_NOT_FOUND') {
      this.videoId = undefined;
      this.sent.clear();
    }
    return accepted(outcome);
  }

  /** Stops here when the agent cancelled meanwhile. */
  private going(): void {
    this.stop.signal.throwIfAborted();
  }

  private say(step: ArticleVideoState['step'], progress = 0, refusal?: VideoRefusal): void {
    if (this.stop.signal.aborted) return;
    const percent = (part: number): number => Math.floor(part * 100);
    if (step === this.state.step && step !== 'OPENING' && refusal === undefined && percent(progress) === percent(this.state.progress)) return;
    this.state = { step, progress, ...(this.original === undefined ? {} : { duration: this.duration(this.original) }), ...(refusal === undefined ? {} : { failure: refusal.code }), ...(refusal?.over === undefined ? {} : { over: refusal.over }) };
    this.changed(this.state);
  }

  private async close(): Promise<void> {
    const original = this.original;
    this.original = undefined;
    await original?.close();
  }
}
