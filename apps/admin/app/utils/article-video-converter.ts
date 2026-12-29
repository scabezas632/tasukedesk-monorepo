import type { ArticleVideo, ArticleVideoVersion } from '@tasuke/sdk';
import { ADTS, BlobSource, CanvasSink, Conversion, FLAC, Input, MATROSKA, MP3, MP4, MPEG_TS, Mp4OutputFormat, OGG, Output, QTFF, Quality, StreamTarget, WAVE, WEBM } from 'mediabunny';
import type { InputVideoTrack } from 'mediabunny';
import { VIDEO_BITRATES, VideoRefusal, articleVideoVersions, coverSize, coverTimes, isDarkPicture } from './article-videos';
import type { PlannedVersion, VideoOriginal } from './article-videos';

/**
 * What reads and converts a video in the agent's browser (ADR-0170 §1), with Mediabunny over the encoders the browser has. Only `useArticleVideo` loads it, with the first video chosen: the
 * library weighs as much as the editor. Versions are written to the browser's private disk as they are made, so a long one is never whole in memory.
 */

/** By name, never the library's list of all: a playlist (HLS) is one of them, and it makes the browser read the addresses it names. */
const FORMATS = [MP4, QTFF, MATROSKA, WEBM, MPEG_TS];
/** A sound may come alone, or be the one of a video. */
const SOUNDS = [MP3, WAVE, ADTS, OGG, FLAC, ...FORMATS];

const canWrite = (): boolean => typeof FileSystemFileHandle === 'function' && 'createWritable' in FileSystemFileHandle.prototype;
const canConvert = (): boolean => typeof VideoEncoder === 'function' && canWrite();

const FOLDER = 'article-videos';
const lockOf = (name: string): string => `tasuke-article-video-${name}`;

interface PrivateFolder {
  readonly folder: FileSystemDirectoryHandle;
  readonly leave: () => Promise<void>;
}

/** A folder for one video, held by a lock while its page is open. What closed pages left is deleted here: nothing else could. */
async function privateFolder(): Promise<PrivateFolder> {
  const all = await (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
  const remove = (name: string): Promise<void> => all.removeEntry(name, { recursive: true }).catch(() => undefined); // the next one tries again
  for await (const name of all.keys()) await navigator.locks.request(lockOf(name), { ifAvailable: true }, (lock) => (lock === null ? undefined : remove(name)));
  const name = crypto.randomUUID();
  const [held, left] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  void navigator.locks.request(lockOf(name), () => {
    held.resolve();
    return left.promise;
  });
  await held.promise;
  return {
    folder: await all.getDirectoryHandle(name, { create: true }),
    leave: () => remove(name).finally(() => left.resolve()),
  };
}

interface Original extends Pick<VideoOriginal, 'duration'> {
  /** As it is seen: after its rotation. */
  readonly width: number;
  readonly height: number;
  readonly input: Input;
  readonly picture: InputVideoTrack;
  /** The second its first picture or sound is at. */
  readonly begins: number;
  readonly pictures: number;
}

async function read(input: Input): Promise<Original> {
  const picture: InputVideoTrack | null = (await input.canRead()) ? await input.getPrimaryVideoTrack() : null;
  if (picture === null) throw new VideoRefusal('VIDEO_UNREADABLE');
  const sound = await input.getPrimaryAudioTrack();
  const tracks = sound === null ? [picture] : [picture, sound];
  const begins = Math.max(0, await input.getFirstTimestamp(tracks)); // a version begins there too
  const { packetCount: pictures } = await picture.computePacketStats();
  return { input, picture, begins, duration: (await input.computeDuration(tracks)) - begins, width: await picture.getDisplayWidth(), height: await picture.getDisplayHeight(), pictures };
}

type ConvertOptions = Parameters<VideoOriginal['convert']>[1];
const noSpace = (error: unknown): boolean => error instanceof Error && error.name === 'QuotaExceededError';
/** Its index goes first, so it plays before it is whole. */
const mp4To = (disk: FileSystemWritableFileStream): Output => new Output({ format: new Mp4OutputFormat({ fastStart: 'reserve' }), target: new StreamTarget(disk, { chunked: true }) });

async function convert({ input, pictures }: Original, folder: FileSystemDirectoryHandle, version: PlannedVersion, { progress, signal }: ConvertOptions): Promise<File> {
  const file = await folder.getFileHandle(version.quality, { create: true });
  const disk = await file.createWritable();
  const output = mp4To(disk);
  const conversion = await Conversion.init({
    input,
    output,
    tracks: 'primary',
    video: {
      width: version.width,
      height: version.height,
      fit: 'fill', // the version already has its shape
      allowTransformationMetadata: false, // turned for good: not every player obeys the mark
      codec: 'avc',
      quality: new Quality({ bitrate: VIDEO_BITRATES[version.quality] }),
      maximumPacketCount: pictures + 64, // the library guesses from the first ones, and a recorded screen may start still
    },
    audio: { codec: 'aac' }, // copied when it already is
    tags: {}, // a phone writes where it filmed
    showWarnings: false,
  });
  const refused = conversion.discardedTracks[0]?.track;
  if (refused !== undefined || signal.aborted) {
    await disk.abort();
    signal.throwIfAborted();
    throw new VideoRefusal(refused?.isVideoTrack() ? 'VIDEO_NOT_CONVERTIBLE' : 'VIDEO_SOUND_NOT_CONVERTIBLE');
  }
  const stop = (): void => void conversion.cancel();
  signal.addEventListener('abort', stop, { once: true });
  conversion.onProgress = progress;
  try {
    await conversion.execute();
    return await file.getFile();
  } catch (error) {
    await output.cancel(); // until it lets go of the file
    throw noSpace(error) ? new VideoRefusal('VIDEO_NO_SPACE') : error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

const context = (width: number, height: number): OffscreenCanvasRenderingContext2D => {
  const drawn = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (drawn === null) throw new Error('This browser draws nothing outside the page.');
  return drawn;
};

/** ADR-0179 §3: the first picture of its first seconds that is not in black. JPEG, which every browser writes. */
async function coverOf({ picture, begins, duration, ...measures }: Original): Promise<File | undefined> {
  const { width, height } = coverSize(measures);
  const seconds = coverTimes(duration).map((second) => begins + second);
  const small = context(32, 18);
  for await (const found of new CanvasSink(picture, { width, height, fit: 'fill' }).canvasesAtTimestamps(seconds)) {
    if (found === null) continue;
    small.drawImage(found.canvas, 0, 0, 32, 18);
    if (isDarkPicture(small.getImageData(0, 0, 32, 18).data)) continue;
    const whole = context(width, height);
    whole.drawImage(found.canvas, 0, 0);
    return new File([await whole.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })], 'cover.jpg', { type: 'image/jpeg' });
  }
  return undefined;
}

/** What was read, with the folder its versions are written to. */
async function opened(input: Input, about: Pick<VideoOriginal, 'duration' | 'versions' | 'cover'>, write: (folder: FileSystemDirectoryHandle, version: PlannedVersion, options: ConvertOptions) => Promise<File>): Promise<VideoOriginal> {
  const { folder, leave } = await privateFolder();
  let writing: Promise<unknown> = Promise.resolve();
  return {
    ...about,
    convert(version, options) {
      const written = write(folder, version, options);
      writing = written.catch(() => undefined);
      return written;
    },
    async close() {
      await writing; // what is being written cannot be deleted
      input.dispose();
      await leave();
    },
  };
}

export async function openVideo(file: File): Promise<VideoOriginal> {
  if (!canConvert()) throw new VideoRefusal('VIDEO_NOT_CONVERTIBLE');
  const input = new Input({ source: new BlobSource(file), formats: FORMATS });
  const original = await read(input).catch(() => {
    input.dispose();
    throw new VideoRefusal('VIDEO_UNREADABLE');
  });
  return opened(input, { duration: original.duration, versions: articleVideoVersions(original), cover: () => coverOf(original) }, (folder, version, options) => convert(original, folder, version, options));
}

interface Sound {
  readonly input: Input;
  /** The second its file begins at. The sound of a video may begin after its picture, and it is joined just as late. */
  readonly begins: number;
  readonly lasts: number;
}

async function soundOf(input: Input): Promise<Sound> {
  const sound = (await input.canRead()) ? await input.getPrimaryAudioTrack() : null;
  if (sound === null) throw new VideoRefusal('AUDIO_UNREADABLE');
  const begins = Math.max(0, await input.getFirstTimestamp());
  return { input, begins, lasts: (await sound.computeDuration()) - begins };
}

/** Brings a version from where the installation keeps it to the private disk of the browser. */
async function bring({ address: { url, method, headers }, size }: ArticleVideoVersion, file: FileSystemFileHandle, { progress, signal }: ConvertOptions): Promise<File> {
  try {
    const answer = await fetch(url, { method, headers, signal, cache: 'no-store' }); // it is written to the disk already, and it may be hundreds of megabytes
    if (!answer.ok || answer.body === null) throw new Error(String(answer.status));
    let here = 0;
    const counting = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(bytes, on) {
        here += bytes.byteLength;
        progress(here / size);
        on.enqueue(bytes);
      },
    });
    await answer.body.pipeThrough(counting).pipeTo(await file.createWritable(), { signal });
    return await file.getFile();
  } catch (error) {
    signal.throwIfAborted();
    throw new VideoRefusal(noSpace(error) ? 'VIDEO_NO_SPACE' : 'VIDEO_DOWNLOAD_FAILED');
  }
}

/** How much of joining a version is bringing it here. */
const BRINGING = 0.8;

/** One version with its picture as it is and the other sound: no longer than the picture, and silence where it is shorter. */
async function join({ input, begins, lasts }: Sound, version: ArticleVideoVersion, folder: FileSystemDirectoryHandle, { progress, signal }: ConvertOptions): Promise<File> {
  const name = `picture-${version.quality}`;
  const picture = new Input({ source: new BlobSource(await bring(version, await folder.getFileHandle(name, { create: true }), { progress: (part) => progress(part * BRINGING), signal })), formats: [MP4] });
  const file = await folder.getFileHandle(version.quality, { create: true });
  const output = mp4To(await file.createWritable());
  const both: Conversion[] = [];
  const stop = (): void => void Promise.all(both.map((one) => one.cancel()));
  signal.addEventListener('abort', stop, { once: true });
  try {
    const shared = { output, composable: true, tracks: 'primary', showWarnings: false } as const;
    const pictures = await Conversion.init({ ...shared, input: picture, audio: { discard: true } });
    const sound = await Conversion.init({ ...shared, input, video: { discard: true }, audio: { codec: 'aac' }, trim: { start: begins, end: begins + Math.min(lasts, await picture.computeDuration()) } });
    if (sound.utilizedTracks.length === 0) throw new VideoRefusal('AUDIO_NOT_CONVERTIBLE');
    both.push(pictures, sound);
    signal.throwIfAborted();
    pictures.onProgress = (part) => progress(BRINGING + (1 - BRINGING) * part);
    await output.start();
    await Promise.all(both.map((one) => one.execute()));
    await output.finalize();
    await folder.removeEntry(name);
    return await file.getFile();
  } catch (error) {
    stop();
    await output.cancel(); // until it lets go of the file
    signal.throwIfAborted();
    if (error instanceof VideoRefusal) throw error;
    throw new VideoRefusal(noSpace(error) ? 'VIDEO_NO_SPACE' : 'AUDIO_NOT_JOINED');
  } finally {
    signal.removeEventListener('abort', stop);
    picture.dispose();
  }
}

/**
 * ADR-0179 §6: the sound of another language for a video the article already has. The customers watch another whole video, so each version is brought here and joined to the sound, without
 * converting its picture again. `watched` gives the versions there are, each time with addresses that work.
 */
export async function openSound(file: File, watched: () => Promise<ArticleVideo>): Promise<VideoOriginal> {
  if (!canWrite()) throw new VideoRefusal('AUDIO_NOT_CONVERTIBLE');
  const input = new Input({ source: new BlobSource(file), formats: SOUNDS });
  const there = async (): Promise<ArticleVideo> => {
    try {
      return await watched();
    } catch {
      throw new VideoRefusal('VIDEO_DOWNLOAD_FAILED');
    }
  };
  try {
    const sound = await soundOf(input).catch(() => {
      throw new VideoRefusal('AUDIO_UNREADABLE');
    });
    const { duration, versions } = await there();
    const over = Math.round(sound.lasts - duration); // the length of the video is told in whole seconds
    if (over > 0) throw new VideoRefusal('AUDIO_TOO_LONG', over);
    const planned = versions.map(({ quality, width, height }) => ({ quality, width, height }));
    return await opened(input, { duration, versions: planned, cover: () => Promise.resolve(undefined) }, async (folder, { quality }, options) => {
      const version = (await there()).versions.find((one) => one.quality === quality);
      if (version === undefined) throw new VideoRefusal('VIDEO_DOWNLOAD_FAILED');
      return join(sound, version, folder, options);
    });
  } catch (error) {
    input.dispose();
    throw error;
  }
}
