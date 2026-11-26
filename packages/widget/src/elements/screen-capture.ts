/**
 * A screenshot for the draft (ADR-0122): the browser asks the customer what to share (`getDisplayMedia`, no audio), the widget takes one frame of it as a PNG
 * and stops sharing at once. Nothing is captured without that permission: no DOM-rendering library draws the page behind the customer's back.
 */

/** Before the frame (`start`: hide what covers the page) and after it, whatever happened (`end`: show it again). */
export type ScreenCapturePhase = 'start' | 'end';

/**
 * The event a picker fires around the frame (ADR-0122 §3): it bubbles and crosses shadow roots up to the launcher, which hides its overlays and stops it there.
 * Internal: not a `tasuke:*` event and no contract with the host page, which never hears it from a launcher.
 */
export const SCREEN_CAPTURE_EVENT = 'tasuke-internal-screen-capture';
/**
 * `start` carries `settled`, which resolves once the capture is over (tracks stopped), whatever happened: a listener that never hears `end` (the picker left
 * the page meanwhile, so its `end` fires on a detached node) still knows when to show its overlays again.
 */
export type ScreenCaptureDetail = { readonly phase: 'start'; readonly settled: Promise<void> } | { readonly phase: 'end' };

/** How long a listener keeps its overlays hidden at most, should a capture never settle (ADR-0122 §3). */
export const SCREEN_CAPTURE_MAX_MS = 10_000;

export type CaptureResult = { readonly kind: 'captured'; readonly file: File } | { readonly kind: 'cancelled' } | { readonly kind: 'failed' };

/** What a capture takes from the browser, injectable for tests. */
export interface ScreenCaptureEnvironment {
  readonly mediaDevices: Pick<MediaDevices, 'getDisplayMedia'> | undefined;
  /** One frame of the stream as a PNG. */
  grabFrame(stream: MediaStream): Promise<Blob>;
  /** Resolves once the page painted without what was hidden. */
  nextPaint(): Promise<void>;
  now(): Date;
}

export interface CaptureRequest {
  /** The file's name for the moment it was taken (its copy comes from i18n). */
  readonly name: (at: Date) => string;
  readonly announce: (detail: ScreenCaptureDetail) => void;
}

/** Hints a browser may ignore: the current tab first, the tab itself offered, no audio. */
const DISPLAY_MEDIA_OPTIONS = { video: true, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' } as DisplayMediaStreamOptions;

/** The customer did not share (closed the prompt, denied it): nothing to say. */
const CANCELLED = new Set(['NotAllowedError', 'AbortError']);

/** Mobile browsers have no screen sharing: the button is not offered there. */
export function canCaptureScreen(mediaDevices: Partial<Pick<MediaDevices, 'getDisplayMedia'>> | undefined = globalThis.navigator?.mediaDevices): boolean {
  return typeof mediaDevices?.getDisplayMedia === 'function';
}

const two = (value: number): string => String(value).padStart(2, '0');

/** `2026-11-26-1305`: the local date and time to the minute, for the file's name. */
export function screenshotStamp(at: Date): string {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`;
}

/** Asks for the screen, takes one frame while `announce` hides the overlays, and stops every track before showing them again (also on failure). */
export async function captureScreen(request: CaptureRequest, environment: ScreenCaptureEnvironment = browserEnvironment()): Promise<CaptureResult> {
  if (environment.mediaDevices === undefined || !canCaptureScreen(environment.mediaDevices)) return { kind: 'failed' };
  let stream: MediaStream;
  try {
    stream = await environment.mediaDevices.getDisplayMedia(DISPLAY_MEDIA_OPTIONS);
  } catch (error) {
    return error instanceof Error && CANCELLED.has(error.name) ? { kind: 'cancelled' } : { kind: 'failed' };
  }
  let settle: () => void = () => undefined;
  const settled = new Promise<void>((resolve) => (settle = resolve));
  request.announce({ phase: 'start', settled });
  try {
    await environment.nextPaint();
    const frame = await environment.grabFrame(stream);
    return { kind: 'captured', file: new File([frame], request.name(environment.now()), { type: 'image/png' }) };
  } catch {
    return { kind: 'failed' };
  } finally {
    for (const track of stream.getTracks()) track.stop();
    settle();
    request.announce({ phase: 'end' });
  }
}

/** The browser's own parts. */
export function browserEnvironment(): ScreenCaptureEnvironment {
  return { mediaDevices: globalThis.navigator?.mediaDevices, grabFrame, nextPaint, now: () => new Date() };
}

/** Two animation frames: the hidden overlays are gone from what the screen shows. */
const nextPaint = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

interface ImageCaptureLike {
  grabFrame(): Promise<ImageBitmap>;
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureLike;

/** One frame through `ImageCapture` where it exists (Chromium), else through a muted `<video>` (Firefox, Safari); drawn on a canvas and encoded as PNG. */
async function grabFrame(stream: MediaStream): Promise<Blob> {
  const [track] = stream.getVideoTracks();
  if (track === undefined) throw new Error('The shared stream has no video');
  const ImageCapture = (globalThis as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;
  if (ImageCapture !== undefined) {
    const bitmap = await new ImageCapture(track).grabFrame();
    try {
      return await encode(bitmap, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
    await sized(video);
    if (video.videoWidth === 0 || video.videoHeight === 0) throw new Error('The shared video has no size');
    return await encode(video, video.videoWidth, video.videoHeight);
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

/** How long a `<video>` may take to show its first frame before the capture fails. */
const FIRST_FRAME_MS = 3_000;

/** A playing stream may not know its size yet: waits for its first frame (`requestVideoFrameCallback`) or its metadata, at most `FIRST_FRAME_MS`. */
function sized(video: HTMLVideoElement): Promise<void> {
  if (video.videoWidth > 0 && video.videoHeight > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, FIRST_FRAME_MS);
    function done(): void {
      clearTimeout(timer);
      video.removeEventListener('loadedmetadata', done);
      resolve();
    }
    video.addEventListener('loadedmetadata', done);
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(done);
  });
}

async function encode(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('No 2D canvas');
  context.drawImage(source, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob === null) throw new Error('The frame could not be encoded');
  return blob;
}
