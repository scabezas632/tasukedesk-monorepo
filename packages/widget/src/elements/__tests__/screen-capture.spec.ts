import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserEnvironment, canCaptureScreen, captureScreen, screenshotStamp } from '../screen-capture.js';
import type { ScreenCaptureDetail, ScreenCaptureEnvironment } from '../screen-capture.js';

/** A stream with one video track that records whether it was stopped. */
function aStream() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
  return { stream, track };
}

const named = (name: string) => Object.assign(new Error(name), { name });
const png = () => new Blob(['png-bytes'], { type: 'image/png' });

/** An environment whose browser parts are fakes, recording the order things happened in. */
function anEnvironment(overrides: Partial<ScreenCaptureEnvironment> = {}) {
  const steps: string[] = [];
  const { stream, track } = aStream();
  track.stop.mockImplementation(() => void steps.push('stop'));
  const getDisplayMedia = vi.fn(() => {
    steps.push('permission');
    return Promise.resolve(stream);
  });
  const environment: ScreenCaptureEnvironment = {
    mediaDevices: { getDisplayMedia },
    grabFrame: vi.fn(() => {
      steps.push('frame');
      return Promise.resolve(png());
    }),
    nextPaint: vi.fn(() => {
      steps.push('paint');
      return Promise.resolve();
    }),
    now: () => new Date(2026, 10, 26, 13, 5, 42),
    ...overrides,
  };
  return { environment, steps, track, getDisplayMedia };
}

const request = (steps: string[]) => ({
  name: (at: Date) => `captura-${screenshotStamp(at)}.png`,
  announce: (detail: ScreenCaptureDetail) => void steps.push(detail.phase),
});

describe('screen capture (ADR-0122)', () => {
  it('is offered only where the browser can share the screen', () => {
    expect(canCaptureScreen({ getDisplayMedia: () => Promise.resolve(aStream().stream) })).toBe(true);
    expect(canCaptureScreen(undefined)).toBe(false);
    expect(canCaptureScreen({})).toBe(false);
  });

  it('stamps the file name with the local date and time, to the minute', () => {
    expect(screenshotStamp(new Date(2026, 10, 26, 13, 5, 42))).toBe('2026-11-26-1305');
    expect(screenshotStamp(new Date(2026, 0, 2, 9, 7))).toBe('2026-01-02-0907');
  });

  it('asks for the screen without audio, hides the panel, waits for a paint, takes one frame and stops sharing before showing it again', async () => {
    const { environment, steps, getDisplayMedia } = anEnvironment();
    const result = await captureScreen(request(steps), environment);
    expect(getDisplayMedia).toHaveBeenCalledOnce();
    expect(getDisplayMedia.mock.calls[0]).toEqual([{ video: true, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' }]);
    expect(steps).toEqual(['permission', 'start', 'paint', 'frame', 'stop', 'end']);
    expect(result.kind).toBe('captured');
    const file = result.kind === 'captured' ? result.file : undefined;
    expect(file?.name).toBe('captura-2026-11-26-1305.png');
    expect(file?.type).toBe('image/png');
    expect(await file?.text()).toBe('png-bytes');
  });

  // A launcher that never hears `end` (the picker left the page meanwhile) still shows its panel again when `settled` does.
  it('tells when the capture is over with the start itself, whatever happens to the picker', async () => {
    const { environment, track } = anEnvironment({ grabFrame: () => Promise.reject(new Error('no frame')) });
    let settled: Promise<void> | undefined;
    const result = captureScreen({ name: () => 'x.png', announce: (detail) => void (detail.phase === 'start' && (settled = detail.settled)) }, environment);
    await vi.waitFor(() => expect(settled).toBeDefined());
    await settled;
    expect(track.stop).toHaveBeenCalledOnce(); // sharing already stopped when it settles
    expect(await result).toEqual({ kind: 'failed' });
  });

  it.each(['NotAllowedError', 'AbortError'])('says nothing when the customer does not share the screen (%s)', async (name) => {
    const { environment, steps } = anEnvironment({ mediaDevices: { getDisplayMedia: async () => Promise.reject(named(name)) } });
    expect(await captureScreen(request(steps), environment)).toEqual({ kind: 'cancelled' });
    expect(steps).toEqual([]); // the panel was never hidden
  });

  it('fails when the browser cannot share the screen for another reason', async () => {
    const { environment, steps } = anEnvironment({ mediaDevices: { getDisplayMedia: async () => Promise.reject(named('NotReadableError')) } });
    expect(await captureScreen(request(steps), environment)).toEqual({ kind: 'failed' });
    expect(steps).toEqual([]);
  });

  it('stops sharing and shows the panel again when the frame cannot be taken', async () => {
    const { environment, steps, track } = anEnvironment({ grabFrame: async () => Promise.reject(new Error('no frame')) });
    expect(await captureScreen(request(steps), environment)).toEqual({ kind: 'failed' });
    expect(track.stop).toHaveBeenCalledOnce();
    expect(steps).toEqual(['permission', 'start', 'paint', 'stop', 'end']);
  });

  it('fails without asking when the browser has no screen sharing', async () => {
    const { environment, steps } = anEnvironment({ mediaDevices: undefined });
    expect(await captureScreen(request(steps), environment)).toEqual({ kind: 'failed' });
  });
});

describe('one frame through a <video> where the browser has no ImageCapture (ADR-0122 §2)', () => {
  afterEach(() => vi.restoreAllMocks());

  /** A video whose size the test sets; `play` starts it before its size is known, as a stream may. */
  function aVideo(size: { width: number; height: number }) {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const drawn: Array<[number, number]> = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      drawn.push([this.width, this.height]);
      return { drawImage: () => undefined } as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done: BlobCallback) => done(png()));
    let video: HTMLVideoElement | undefined;
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const element = create(tag);
      if (tag === 'video') {
        video = element as HTMLVideoElement;
        Object.defineProperty(video, 'videoWidth', { get: () => size.width });
        Object.defineProperty(video, 'videoHeight', { get: () => size.height });
        Object.defineProperty(video, 'srcObject', { value: null, writable: true }); // the fake stream is no MediaStream
      }
      return element;
    }));
    return { drawn, video: () => video };
  }

  it('waits for the video to know its size before drawing the frame', async () => {
    const size = { width: 0, height: 0 };
    const { drawn, video } = aVideo(size);
    const frame = browserEnvironment().grabFrame(aStream().stream);
    await vi.waitFor(() => expect(video()).toBeDefined());
    await Promise.resolve();
    expect(drawn).toEqual([]);
    Object.assign(size, { width: 1280, height: 720 });
    video()?.dispatchEvent(new Event('loadedmetadata'));
    expect(await (await frame).text()).toBe('png-bytes');
    expect(drawn).toEqual([[1280, 720]]);
  });

  it('fails when the video still has no size, instead of sending an empty picture', async () => {
    const { drawn, video } = aVideo({ width: 0, height: 0 });
    const frame = browserEnvironment().grabFrame(aStream().stream);
    await vi.waitFor(() => expect(video()).toBeDefined());
    await Promise.resolve();
    video()?.dispatchEvent(new Event('loadedmetadata'));
    await expect(frame).rejects.toThrow();
    expect(drawn).toEqual([]);
  });
});
