/**
 * A short screen recording for the draft (ADR-0123): the browser asks the customer what to share (`getDisplayMedia`, never its audio), the widget records it
 * with `MediaRecorder` for 60 seconds at most, at 720p and about 1 Mbps, so a whole clip stays under the 10 MB of a customer file. The customer's voice is
 * added only when they turned «Incluir mi voz» on; a refused microphone records without it. Every track is stopped when the recording ends, whatever happened.
 * Unlike the screenshot (ADR-0122), nothing is hidden meanwhile: the customer needs «Detener».
 */

/** ADR-0123 §1: one minute at most; the recording stops by itself then. */
export const RECORDING_MAX_SECONDS = 60;
const VIDEO_BITS_PER_SECOND = 1_000_000;
const AUDIO_BITS_PER_SECOND = 48_000;

/** What the recorder hands over, and the file it becomes. */
export interface RecordingType {
  /** As the recorder is asked for it, codecs included. */
  readonly mimeType: string;
  /** The file's media type, without codecs: what the API accepts. */
  readonly type: 'video/webm' | 'video/mp4';
  readonly extension: 'webm' | 'mp4';
}

/** The browser's `MediaRecorder`, as far as a recording uses it. */
export interface RecorderLike {
  readonly state: string;
  ondataavailable: ((event: { readonly data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

export interface RecorderConstructor {
  new (stream: MediaStream, options: MediaRecorderOptions): RecorderLike;
  isTypeSupported(type: string): boolean;
}

/** What a recording takes from the browser, injectable for tests. */
export interface ScreenRecordingEnvironment {
  readonly mediaDevices: Partial<Pick<MediaDevices, 'getDisplayMedia' | 'getUserMedia'>> | undefined;
  readonly Recorder: RecorderConstructor | undefined;
  /** One stream of the shared screen's video and the voice. */
  compose(tracks: readonly MediaStreamTrack[]): MediaStream;
  /** Runs `run` every `ms` until the returned function is called. */
  every(ms: number, run: () => void): () => void;
  now(): Date;
}

export interface RecordingRequest {
  /** «Incluir mi voz»: only then is the microphone asked for. */
  readonly withVoice: boolean;
  /** The file's name for the moment the recording started (its copy comes from i18n). */
  readonly name: (at: Date, extension: RecordingType['extension']) => string;
  /** The whole seconds recorded so far, about once a second. */
  readonly onTick: (seconds: number) => void;
  /**
   * Aborted when the view that asked left the page: a screen or a voice the browser gives afterwards is stopped at once and nothing is recorded (the
   * customer would be recorded with no «Detener» in sight).
   */
  readonly signal?: AbortSignal;
}

export type RecordingResult = { readonly kind: 'recorded'; readonly file: File } | { readonly kind: 'failed' };

/** A recording on its way: `stop` ends it early (also called by the time limit and by the browser's «Stop sharing»); `done` gives the clip. */
export interface ScreenRecording {
  stop(): void;
  readonly done: Promise<RecordingResult>;
}

/** `voice` is `denied` when the customer asked for it but the microphone could not be used: the recording goes on without it. */
export type RecordingStart =
  | { readonly kind: 'recording'; readonly recording: ScreenRecording; readonly voice: 'off' | 'on' | 'denied' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed' };

/** ADR-0123 §2: the formats in order of preference, each with the voice codec when there is a voice. */
const CANDIDATES: ReadonlyArray<{ readonly silent: string; readonly voiced: string; readonly type: RecordingType['type']; readonly extension: RecordingType['extension'] }> = [
  { silent: 'video/webm;codecs=vp9', voiced: 'video/webm;codecs=vp9,opus', type: 'video/webm', extension: 'webm' },
  { silent: 'video/webm;codecs=vp8', voiced: 'video/webm;codecs=vp8,opus', type: 'video/webm', extension: 'webm' },
  { silent: 'video/webm', voiced: 'video/webm', type: 'video/webm', extension: 'webm' },
  { silent: 'video/mp4;codecs=avc1', voiced: 'video/mp4;codecs=avc1,mp4a', type: 'video/mp4', extension: 'mp4' },
  { silent: 'video/mp4', voiced: 'video/mp4', type: 'video/mp4', extension: 'mp4' },
];

/** The first format the browser records, or none. */
export function recordingTypeOf(isTypeSupported: (type: string) => boolean, voiced: boolean): RecordingType | undefined {
  for (const candidate of CANDIDATES) {
    const mimeType = voiced ? candidate.voiced : candidate.silent;
    if (isTypeSupported(mimeType)) return { mimeType, type: candidate.type, extension: candidate.extension };
  }
  return undefined;
}

/** Screen content at 720p and 15 frames a second at most; the screen's own audio is never asked for (ADR-0123 §3). Same hints as the screenshot. */
const DISPLAY_MEDIA_OPTIONS = {
  video: { width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 }, frameRate: { ideal: 15, max: 15 } },
  audio: false,
  preferCurrentTab: true,
  selfBrowserSurface: 'include',
} as DisplayMediaStreamOptions;

/** The customer did not share (closed the prompt, denied it): nothing to say. */
const CANCELLED = new Set(['NotAllowedError', 'AbortError']);

/** Mobile browsers have no screen sharing, and some have no recorder or no format of the list: the button is not offered there. */
export function canRecordScreen(environment: Pick<ScreenRecordingEnvironment, 'mediaDevices' | 'Recorder'> = browserRecordingEnvironment()): boolean {
  if (typeof environment.mediaDevices?.getDisplayMedia !== 'function' || environment.Recorder === undefined) return false;
  try {
    return recordingTypeOf((type) => environment.Recorder?.isTypeSupported(type) === true, false) !== undefined;
  } catch {
    return false;
  }
}

/** `0:12`: minutes and two-digit seconds. */
export function formatClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Asks for the screen (and the voice, if asked for), then starts recording. A cancelled prompt is not a failure. */
export async function recordScreen(request: RecordingRequest, environment: ScreenRecordingEnvironment = browserRecordingEnvironment()): Promise<RecordingStart> {
  const { mediaDevices, Recorder } = environment;
  if (mediaDevices?.getDisplayMedia === undefined || Recorder === undefined || !canRecordScreen(environment)) return { kind: 'failed' };
  const abandoned = (): boolean => request.signal?.aborted === true;
  if (abandoned()) return { kind: 'cancelled' };
  let display: MediaStream;
  try {
    display = await mediaDevices.getDisplayMedia(DISPLAY_MEDIA_OPTIONS);
  } catch (error) {
    return error instanceof Error && CANCELLED.has(error.name) ? { kind: 'cancelled' } : { kind: 'failed' };
  }
  let voice: MediaStream | undefined;
  if (request.withVoice) {
    try {
      voice = await mediaDevices.getUserMedia?.({ audio: true, video: false });
    } catch {
      voice = undefined; // refused or unavailable: the recording goes on without it
    }
  }
  const audio = voice?.getAudioTracks() ?? [];
  const streams = voice === undefined ? [display] : [display, voice];
  const stopTracks = (): void => {
    for (const stream of streams) for (const track of stream.getTracks()) track.stop();
  };
  if (abandoned()) {
    stopTracks();
    return { kind: 'cancelled' };
  }
  try {
    const type = recordingTypeOf((candidate) => Recorder.isTypeSupported(candidate), audio.length > 0);
    if (type === undefined) throw new Error('No recording format');
    const options: MediaRecorderOptions = { mimeType: type.mimeType, videoBitsPerSecond: VIDEO_BITS_PER_SECOND };
    if (audio.length > 0) options.audioBitsPerSecond = AUDIO_BITS_PER_SECOND;
    const recorder = new Recorder(environment.compose([...display.getVideoTracks(), ...audio]), options);
    const recording = run(recorder, type, display, request, environment, stopTracks);
    return { kind: 'recording', recording, voice: !request.withVoice ? 'off' : audio.length > 0 ? 'on' : 'denied' };
  } catch {
    stopTracks();
    return { kind: 'failed' };
  }
}

function run(recorder: RecorderLike, type: RecordingType, display: MediaStream, request: RecordingRequest, environment: ScreenRecordingEnvironment, stopTracks: () => void): ScreenRecording {
  const startedAt = environment.now();
  const chunks: Blob[] = [];
  let finish: (result: RecordingResult) => void = () => undefined;
  const done = new Promise<RecordingResult>((resolve) => (finish = resolve));
  let over = false;
  /** `recorder.stop()` was called: `state` is already inactive, but the last chunk and `onstop` are still to come. */
  let stopping = false;
  let cancelTicks: () => void = () => undefined;
  const end = (result: RecordingResult): void => {
    if (over) return;
    over = true;
    cancelTicks();
    for (const track of display.getVideoTracks()) track.removeEventListener('ended', stop);
    stopTracks();
    finish(result);
  };
  function stop(): void {
    if (over || stopping) return;
    if (recorder.state === 'inactive') {
      end({ kind: 'failed' });
      return;
    }
    stopping = true;
    try {
      recorder.stop(); // `onstop` follows, with the last chunk
    } catch {
      end({ kind: 'failed' });
    }
  }
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    if (chunks.length === 0) end({ kind: 'failed' });
    else end({ kind: 'recorded', file: new File(chunks, request.name(startedAt, type.extension), { type: type.type }) });
  };
  recorder.onerror = () => end({ kind: 'failed' });
  recorder.start(1000); // a chunk every second: a clip broken off still keeps what was recorded; a recorder that cannot start throws before anything listens
  for (const track of display.getVideoTracks()) track.addEventListener('ended', stop); // «Stop sharing» in the browser's bar
  cancelTicks = environment.every(1000, () => {
    const seconds = Math.min(RECORDING_MAX_SECONDS, Math.floor((environment.now().getTime() - startedAt.getTime()) / 1000));
    request.onTick(seconds);
    if (seconds >= RECORDING_MAX_SECONDS) stop();
  });
  return { stop, done };
}

/** The browser's own parts. */
export function browserRecordingEnvironment(): ScreenRecordingEnvironment {
  return {
    mediaDevices: globalThis.navigator?.mediaDevices,
    Recorder: (globalThis as { MediaRecorder?: RecorderConstructor }).MediaRecorder,
    compose: (tracks) => new MediaStream([...tracks]),
    every: (ms, run) => {
      const timer = setInterval(run, ms);
      return () => clearInterval(timer);
    },
    now: () => new Date(),
  };
}
