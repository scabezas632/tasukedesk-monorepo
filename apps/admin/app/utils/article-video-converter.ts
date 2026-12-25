import { BlobSource, Conversion, Input, MATROSKA, MP4, MPEG_TS, Mp4OutputFormat, Output, QTFF, Quality, StreamTarget, WEBM } from 'mediabunny';
import type { InputVideoTrack } from 'mediabunny';
import { VideoRefusal } from './article-videos';
import type { PlannedVersion, VideoOriginal } from './article-videos';

/**
 * What reads and converts a video in the agent's browser (ADR-0170 §1), with Mediabunny over the encoders the browser has. Only `useArticleVideo` loads it, with the first video chosen: the
 * library weighs as much as the editor. Versions are written to the browser's private disk as they are made, so a long one is never whole in memory.
 */

/** By name, never the library's list of all: a playlist (HLS) is one of them, and it makes the browser read the addresses it names. */
const FORMATS = [MP4, QTFF, MATROSKA, WEBM, MPEG_TS];

const canConvert = (): boolean => typeof VideoEncoder === 'function' && typeof FileSystemFileHandle === 'function' && 'createWritable' in FileSystemFileHandle.prototype;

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

interface Original extends Pick<VideoOriginal, 'duration' | 'width' | 'height'> {
  readonly input: Input;
  readonly pictures: number;
}

async function read(input: Input): Promise<Original> {
  const picture: InputVideoTrack | null = (await input.canRead()) ? await input.getPrimaryVideoTrack() : null;
  if (picture === null) throw new VideoRefusal('VIDEO_UNREADABLE');
  const sound = await input.getPrimaryAudioTrack();
  const tracks = sound === null ? [picture] : [picture, sound];
  const begins = Math.max(0, await input.getFirstTimestamp(tracks)); // a version begins there too
  const { packetCount: pictures } = await picture.computePacketStats();
  return { input, duration: (await input.computeDuration(tracks)) - begins, width: await picture.getDisplayWidth(), height: await picture.getDisplayHeight(), pictures };
}

async function convert({ input, pictures }: Original, folder: FileSystemDirectoryHandle, version: PlannedVersion, { progress, signal }: Parameters<VideoOriginal['convert']>[1]): Promise<File> {
  const file = await folder.getFileHandle(version.quality, { create: true });
  const disk = await file.createWritable();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'reserve' }), target: new StreamTarget(disk, { chunked: true }) }); // its index goes first, so it plays before it is whole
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
      quality: new Quality({ bitrate: version.bitrate }),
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
    throw error instanceof Error && error.name === 'QuotaExceededError' ? new VideoRefusal('VIDEO_NO_SPACE') : error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export async function openVideo(file: File): Promise<VideoOriginal> {
  if (!canConvert()) throw new VideoRefusal('VIDEO_NOT_CONVERTIBLE');
  const input = new Input({ source: new BlobSource(file), formats: FORMATS });
  const original = await read(input).catch(() => {
    input.dispose();
    throw new VideoRefusal('VIDEO_UNREADABLE');
  });
  const { folder, leave } = await privateFolder();
  let converting: Promise<unknown> = Promise.resolve();
  return {
    duration: original.duration,
    width: original.width,
    height: original.height,
    convert(version, options) {
      const converted = convert(original, folder, version, options);
      converting = converted.catch(() => undefined);
      return converted;
    },
    async close() {
      await converting; // what is being written cannot be deleted
      input.dispose();
      await leave();
    },
  };
}
