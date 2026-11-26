import { describe, expect, it, vi } from 'vitest';
import { canRecordScreen, formatClock, recordingTypeOf, recordScreen, RECORDING_MAX_SECONDS } from '../screen-recording.js';
import type { RecorderLike, RecordingRequest, ScreenRecording, ScreenRecordingEnvironment } from '../screen-recording.js';

const named = (name: string) => Object.assign(new Error(name), { name });

/** A track that records whether it was stopped and lets the test end it, as the browser's own «Stop sharing» does. */
function aTrack(kind: 'video' | 'audio') {
  const listeners: Array<() => void> = [];
  const track = {
    kind,
    stop: vi.fn(),
    addEventListener: (type: string, listener: () => void) => void (type === 'ended' && listeners.push(listener)),
    removeEventListener: () => undefined,
    end: () => listeners.forEach((listener) => listener()),
  };
  return track;
}

const streamOf = (...tracks: Array<ReturnType<typeof aTrack>>) =>
  ({ getTracks: () => tracks, getVideoTracks: () => tracks.filter((t) => t.kind === 'video'), getAudioTracks: () => tracks.filter((t) => t.kind === 'audio') }) as unknown as MediaStream;

/** A recorder that hands over one chunk when stopped (unless told it recorded nothing), like the browser's. */
class FakeRecorder implements RecorderLike {
  static created: FakeRecorder[] = [];
  static supported = new Set(['video/webm;codecs=vp9', 'video/webm;codecs=vp9,opus', 'video/webm']);
  static chunks: Blob[] = [new Blob(['clip-bytes'])];
  /** Like a real recorder: `state` turns inactive at once, `onstop` follows later (`flush`). */
  static deferStop = false;
  pendingStop: (() => void) | undefined;
  static isTypeSupported = (type: string): boolean => FakeRecorder.supported.has(type);
  state: 'inactive' | 'recording' = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  started = 0;
  constructor(
    readonly stream: MediaStream,
    readonly options: MediaRecorderOptions,
  ) {
    FakeRecorder.created.push(this);
  }
  start(): void {
    this.state = 'recording';
    this.started += 1;
  }
  stop(): void {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    const finish = () => {
      for (const data of FakeRecorder.chunks) this.ondataavailable?.({ data });
      this.onstop?.();
    };
    if (FakeRecorder.deferStop) this.pendingStop = finish;
    else finish();
  }
}

/** A clock the test moves, and the one ticking timer the recording uses. */
function anEnvironment(overrides: Partial<ScreenRecordingEnvironment> = {}) {
  FakeRecorder.created = [];
  FakeRecorder.deferStop = false;
  FakeRecorder.chunks = [new Blob(['clip-bytes'])];
  FakeRecorder.supported = new Set(['video/webm;codecs=vp9', 'video/webm;codecs=vp9,opus', 'video/webm']);
  const display = aTrack('video');
  const mic = aTrack('audio');
  let now = new Date(2026, 10, 26, 13, 5, 0).getTime();
  let tick: (() => void) | undefined;
  const cancel = vi.fn(() => void (tick = undefined));
  const getDisplayMedia = vi.fn(() => Promise.resolve(streamOf(display)));
  const getUserMedia = vi.fn(() => Promise.resolve(streamOf(mic)));
  const composed: unknown[][] = [];
  const environment: ScreenRecordingEnvironment = {
    mediaDevices: { getDisplayMedia, getUserMedia },
    Recorder: FakeRecorder,
    compose: (tracks) => {
      composed.push([...tracks]);
      return streamOf(...(tracks as unknown as Array<ReturnType<typeof aTrack>>));
    },
    every: (_ms, run) => {
      tick = run;
      return cancel;
    },
    now: () => new Date(now),
    ...overrides,
  };
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds; i += 1) {
      now += 1000;
      tick?.();
    }
  };
  return { environment, display, mic, getDisplayMedia, getUserMedia, composed, advance, cancel };
}

function aRequest(overrides: Partial<RecordingRequest> = {}) {
  const ticks: number[] = [];
  const request: RecordingRequest = {
    withVoice: false,
    name: (at, extension) => `grabacion-${at.getHours()}${at.getMinutes()}.${extension}`,
    onTick: (seconds) => void ticks.push(seconds),
    ...overrides,
  };
  return { request, ticks };
}

describe('screen recording (ADR-0123)', () => {
  it('is offered only where the browser can share the screen and record one of the formats', () => {
    const { environment } = anEnvironment();
    expect(canRecordScreen(environment)).toBe(true);
    expect(canRecordScreen({ ...environment, mediaDevices: {} })).toBe(false);
    expect(canRecordScreen({ ...environment, mediaDevices: undefined })).toBe(false);
    expect(canRecordScreen({ ...environment, Recorder: undefined })).toBe(false);
    FakeRecorder.supported = new Set(['video/x-matroska']);
    expect(canRecordScreen(environment)).toBe(false);
  });

  it('picks the first format the browser records: webm VP9, VP8, webm, then mp4 H.264, mp4; with the voice codec when there is a voice', () => {
    const only = (...types: string[]) => (type: string) => types.includes(type);
    expect(recordingTypeOf(only('video/webm;codecs=vp9', 'video/webm'), false)).toEqual({ mimeType: 'video/webm;codecs=vp9', type: 'video/webm', extension: 'webm' });
    expect(recordingTypeOf(only('video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9'), true)?.mimeType).toBe('video/webm;codecs=vp9,opus');
    expect(recordingTypeOf(only('video/webm;codecs=vp8', 'video/webm'), false)?.mimeType).toBe('video/webm;codecs=vp8');
    expect(recordingTypeOf(only('video/webm'), false)?.mimeType).toBe('video/webm');
    expect(recordingTypeOf(only('video/mp4;codecs=avc1', 'video/mp4'), false)).toEqual({ mimeType: 'video/mp4;codecs=avc1', type: 'video/mp4', extension: 'mp4' });
    expect(recordingTypeOf(only('video/mp4;codecs=avc1,mp4a', 'video/mp4'), true)?.mimeType).toBe('video/mp4;codecs=avc1,mp4a');
    expect(recordingTypeOf(only('video/mp4'), true)?.mimeType).toBe('video/mp4');
    expect(recordingTypeOf(only('video/ogg'), false)).toBeUndefined();
  });

  it('reads the time as minutes and seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(12)).toBe('0:12');
    expect(formatClock(60)).toBe('1:00');
    expect(RECORDING_MAX_SECONDS).toBe(60);
  });

  it('asks for the screen at 720p and 15 frames at most, never its audio, records about 1 Mbps and gives a webm named after when it started', async () => {
    const { environment, display, getDisplayMedia, getUserMedia, advance } = anEnvironment();
    const { request, ticks } = aRequest();
    const started = await recordScreen(request, environment);
    expect(getDisplayMedia.mock.calls[0]).toEqual([
      { video: { width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 }, frameRate: { ideal: 15, max: 15 } }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' },
    ]);
    expect(getUserMedia).not.toHaveBeenCalled(); // the voice is off by default
    expect(started.kind).toBe('recording');
    if (started.kind !== 'recording') return;
    expect(started.voice).toBe('off');
    const [recorder] = FakeRecorder.created;
    expect(recorder?.options).toEqual({ mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 1_000_000 });
    expect(recorder?.started).toBe(1);
    advance(12);
    expect(ticks.at(-1)).toBe(12);
    started.recording.stop();
    const result = await started.recording.done;
    expect(result.kind).toBe('recorded');
    const file = result.kind === 'recorded' ? result.file : undefined;
    expect(file?.name).toBe('grabacion-135.webm');
    expect(file?.type).toBe('video/webm');
    expect(await file?.text()).toBe('clip-bytes');
    expect(display.stop).toHaveBeenCalled();
  });

  it('adds the microphone only when the customer turned their voice on, and stops it too', async () => {
    const { environment, display, mic, getUserMedia, composed } = anEnvironment();
    const started = await recordScreen(aRequest({ withVoice: true }).request, environment);
    expect(getUserMedia.mock.calls[0]).toEqual([{ audio: true, video: false }]);
    if (started.kind !== 'recording') throw new Error('not recording');
    expect(started.voice).toBe('on');
    expect(composed[0]).toEqual([display, mic]);
    expect(FakeRecorder.created[0]?.options).toEqual({ mimeType: 'video/webm;codecs=vp9,opus', videoBitsPerSecond: 1_000_000, audioBitsPerSecond: 48_000 });
    started.recording.stop();
    await started.recording.done;
    expect(display.stop).toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalled();
  });

  it('records without a voice, and says so, when the microphone is refused', async () => {
    const base = anEnvironment();
    const { display, composed } = base;
    const environment = { ...base.environment, mediaDevices: { getDisplayMedia: base.getDisplayMedia, getUserMedia: async () => Promise.reject(named('NotAllowedError')) } };
    const started = await recordScreen(aRequest({ withVoice: true }).request, environment);
    if (started.kind !== 'recording') throw new Error('not recording');
    expect(started.voice).toBe('denied');
    expect(composed[0]).toEqual([display]);
    expect(FakeRecorder.created[0]?.options.mimeType).toBe('video/webm;codecs=vp9');
  });

  it('stops by itself at one minute', async () => {
    const { environment, display, advance, cancel } = anEnvironment();
    const { request, ticks } = aRequest();
    const started = await recordScreen(request, environment);
    if (started.kind !== 'recording') throw new Error('not recording');
    advance(59);
    expect(FakeRecorder.created[0]?.state).toBe('recording');
    advance(1);
    expect(ticks.at(-1)).toBe(60);
    expect((await started.recording.done).kind).toBe('recorded');
    expect(FakeRecorder.created[0]?.state).toBe('inactive');
    expect(display.stop).toHaveBeenCalled();
    expect(cancel).toHaveBeenCalled();
  });

  it.each([
    ['the time limit', (_: ScreenRecording, advance: (seconds: number) => void, end: () => void) => (advance(60), end)],
    ['«Stop sharing»', (_: ScreenRecording, _advance: (seconds: number) => void, end: () => void) => (end(), end)],
  ])('keeps the clip when %s and «Detener» both stop it before the recorder hands it over', async (_name, first) => {
    const { environment, display, advance } = anEnvironment();
    FakeRecorder.deferStop = true;
    const started = await recordScreen(aRequest().request, environment);
    if (started.kind !== 'recording') throw new Error('not recording');
    first(started.recording, advance, () => display.end());
    started.recording.stop(); // «Detener», pressed while the recorder still finishes
    started.recording.stop();
    FakeRecorder.created[0]?.pendingStop?.();
    expect((await started.recording.done).kind).toBe('recorded');
  });

  it('stops the shared screen at once and never records when the view left while the browser asked', async () => {
    const { environment, display } = anEnvironment();
    let share: (stream: MediaStream) => void = () => undefined;
    const pending = { ...environment, mediaDevices: { ...environment.mediaDevices, getDisplayMedia: () => new Promise<MediaStream>((resolve) => (share = resolve)) } };
    const abandon = new AbortController();
    const result = recordScreen(aRequest({ signal: abandon.signal }).request, pending);
    abandon.abort();
    share(streamOf(display));
    expect(await result).toEqual({ kind: 'cancelled' });
    expect(display.stop).toHaveBeenCalled();
    expect(FakeRecorder.created).toEqual([]);
  });

  it('stops the screen and the microphone at once and never records when the view left while the browser asked for the voice', async () => {
    const { environment, display, mic, getDisplayMedia } = anEnvironment();
    let give: (stream: MediaStream) => void = () => undefined;
    const pending = { ...environment, mediaDevices: { getDisplayMedia, getUserMedia: () => new Promise<MediaStream>((resolve) => (give = resolve)) } };
    const abandon = new AbortController();
    const result = recordScreen(aRequest({ withVoice: true, signal: abandon.signal }).request, pending);
    await vi.waitFor(() => expect(getDisplayMedia).toHaveBeenCalled());
    await Promise.resolve();
    abandon.abort();
    give(streamOf(mic));
    expect(await result).toEqual({ kind: 'cancelled' });
    expect(display.stop).toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalled();
    expect(FakeRecorder.created).toEqual([]);
  });

  it('asks nothing when the view already left', async () => {
    const { environment, getDisplayMedia } = anEnvironment();
    const abandon = new AbortController();
    abandon.abort();
    expect(await recordScreen(aRequest({ signal: abandon.signal }).request, environment)).toEqual({ kind: 'cancelled' });
    expect(getDisplayMedia).not.toHaveBeenCalled();
  });

  it('stops when the customer stops sharing from the browser', async () => {
    const { environment, display } = anEnvironment();
    const started = await recordScreen(aRequest().request, environment);
    if (started.kind !== 'recording') throw new Error('not recording');
    display.end();
    expect((await started.recording.done).kind).toBe('recorded');
  });

  it('gives an mp4 where the browser records only mp4', async () => {
    const { environment } = anEnvironment();
    FakeRecorder.supported = new Set(['video/mp4;codecs=avc1', 'video/mp4']);
    const started = await recordScreen(aRequest().request, environment);
    if (started.kind !== 'recording') throw new Error('not recording');
    started.recording.stop();
    const result = await started.recording.done;
    expect(result.kind === 'recorded' && [result.file.name, result.file.type]).toEqual(['grabacion-135.mp4', 'video/mp4']);
  });

  it('fails, with every track stopped, when nothing was recorded', async () => {
    const { environment, display } = anEnvironment();
    FakeRecorder.chunks = [new Blob([])];
    const started = await recordScreen(aRequest().request, environment);
    if (started.kind !== 'recording') throw new Error('not recording');
    started.recording.stop();
    expect(await started.recording.done).toEqual({ kind: 'failed' });
    expect(display.stop).toHaveBeenCalled();
  });

  it('fails, with every track stopped, when the recorder breaks', async () => {
    const { environment, display, mic } = anEnvironment();
    const started = await recordScreen(aRequest({ withVoice: true }).request, environment);
    if (started.kind !== 'recording') throw new Error('not recording');
    FakeRecorder.created[0]?.onerror?.();
    expect(await started.recording.done).toEqual({ kind: 'failed' });
    expect(display.stop).toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalled();
  });

  it('fails, with every track stopped, when the recorder cannot start', async () => {
    const { environment, display } = anEnvironment({
      Recorder: Object.assign(
        class {
          constructor() {
            throw new Error('NotSupportedError');
          }
        },
        { isTypeSupported: () => true },
      ) as unknown as ScreenRecordingEnvironment['Recorder'],
    });
    expect(await recordScreen(aRequest().request, environment)).toEqual({ kind: 'failed' });
    expect(display.stop).toHaveBeenCalled();
  });

  it.each(['NotAllowedError', 'AbortError'])('says nothing when the customer does not share the screen (%s), and never asks for the microphone', async (name) => {
    const { environment, getUserMedia } = anEnvironment({ mediaDevices: { getDisplayMedia: async () => Promise.reject(named(name)), getUserMedia: vi.fn() } });
    expect(await recordScreen(aRequest({ withVoice: true }).request, environment)).toEqual({ kind: 'cancelled' });
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('fails when the screen cannot be shared for another reason', async () => {
    const { environment } = anEnvironment({ mediaDevices: { getDisplayMedia: async () => Promise.reject(named('NotReadableError')) } });
    expect(await recordScreen(aRequest().request, environment)).toEqual({ kind: 'failed' });
  });

  it('fails without asking where the browser cannot record', async () => {
    const { environment, getDisplayMedia } = anEnvironment();
    expect(await recordScreen(aRequest().request, { ...environment, Recorder: undefined })).toEqual({ kind: 'failed' });
    expect(getDisplayMedia).not.toHaveBeenCalled();
  });
});
