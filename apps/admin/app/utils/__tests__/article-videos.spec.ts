import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArticleVideoJob, VideoRefusal, articleVideoVersions, canRetryVideo, coverSize, coverTimes, formatVideoLength, isDarkPicture, sendVideoVersion } from '../article-videos';
import type { ArticleVideoDeps, ArticleVideoState, PlannedVersion, VideoOriginal } from '../article-videos';

const sizes = (width: number, height: number) => articleVideoVersions({ width, height }).map((version) => `${version.quality} ${version.width}x${version.height}`);

describe('the versions a video is converted to (ADR-0170 §1)', () => {
  it('are three, from the best to the lightest', () => {
    expect(articleVideoVersions({ width: 3840, height: 2160 })).toEqual([
      { quality: '1080p', width: 1920, height: 1080 },
      { quality: '720p', width: 1280, height: 720 },
      { quality: '480p', width: 854, height: 480 },
    ]);
  });

  it.each([
    ['filmed upright', 1080, 1920, ['1080p 1080x1920', '720p 720x1280', '480p 480x854']],
    ['wider than a screen', 2560, 1080, ['1080p 1920x810', '720p 1280x540', '480p 854x360']],
    ['almost square', 1440, 1080, ['1080p 1440x1080', '720p 960x720', '480p 640x480']],
  ])('keep the shape of one %s', (_name, width, height, expected) => {
    expect(sizes(width, height)).toEqual(expected);
  });

  it.each([
    ['between two qualities', 1600, 900, ['1080p 1600x900', '720p 1280x720', '480p 854x480']],
    ['as large as one', 1280, 720, ['720p 1280x720', '480p 854x480']],
    ['smaller than all', 640, 360, ['480p 640x360']],
    ['with odd sides', 641, 361, ['480p 640x360']],
    ['of a few points', 1, 1, ['480p 2x2']],
  ])('never enlarge an original %s, nor repeat a size', (_name, width, height, expected) => {
    expect(sizes(width, height)).toEqual(expected);
  });
});

it('says how long a video is in minutes and seconds', () => {
  expect([9, 90, 1800].map(formatVideoLength)).toEqual(['0:09', '1:30', '30:00']);
});

describe('the cover of a video (ADR-0179 §3)', () => {
  it('is looked for in its first seconds, or halfway through one of a second', () => {
    expect(coverTimes(600)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(coverTimes(3.5)).toEqual([1, 2, 3]);
    expect(coverTimes(3)).toEqual([1, 2]);
    expect(coverTimes(1)).toEqual([0.5]);
  });

  it('is no larger than what shows it, and never enlarged', () => {
    expect([coverSize({ width: 3840, height: 2160 }), coverSize({ width: 1080, height: 1920 }), coverSize({ width: 640, height: 360 })]).toEqual([
      { width: 1280, height: 720 },
      { width: 720, height: 1280 },
      { width: 640, height: 360 },
    ]);
  });

  it('is not a black picture, nor one that hardly shows anything', () => {
    const pixels = (...levels: number[]) => new Uint8ClampedArray(levels.flatMap((level) => [level, level, level, 255]));
    expect([pixels(0, 0, 0, 0), pixels(16, 16, 20, 18), pixels(0, 0, 0, 255), pixels(120, 90, 200, 30)].map(isDarkPicture)).toEqual([true, true, false, false]);
    expect(isDarkPicture(new Uint8ClampedArray([0, 0, 255, 255]))).toBe(false); // a slide of plain blue is no black one
  });
});

describe('a video on its way to an article', () => {
  const file = new File(['original'], 'demo.mov');
  const ADDRESS = { method: 'PUT' as const, url: 'https://store.example/v', headers: { 'content-type': 'video/mp4' }, expiresAt: '2026-12-25T13:00:00.000Z' };
  let said: ArticleVideoState[];
  let log: string[];
  let original: VideoOriginal;
  let deps: ArticleVideoDeps;
  beforeEach(() => {
    said = [];
    log = [];
    original = {
      duration: 61.2,
      versions: articleVideoVersions({ width: 1280, height: 720 }),
      convert: vi.fn((version: PlannedVersion, { progress }: { progress: (part: number) => void }) => {
        log.push(`convert ${version.quality}`);
        progress(0.5);
        return Promise.resolve(new File(['x'.repeat(version.quality === '720p' ? 300 : 100)], version.quality));
      }),
      cover: vi.fn(() => Promise.resolve(new File(['cover'], 'cover'))),
      close: vi.fn(() => Promise.resolve(void log.push('close'))),
    };
    deps = {
      open: vi.fn(() => Promise.resolve(original)),
      start: vi.fn((body: unknown) => {
        log.push(`start ${JSON.stringify(body)}`);
        return Promise.resolve({ ok: true as const, id: 'v1' });
      }),
      address: vi.fn((id: string, quality: string) => {
        log.push(`address ${id} ${quality}`);
        return Promise.resolve({ ok: true as const, ...ADDRESS });
      }),
      send: vi.fn((_address: unknown, version: Blob, { progress }: { progress: (sent: number) => void }) => {
        log.push(`send ${String(version.size)}`);
        progress(version.size / 2);
        return Promise.resolve();
      }),
      complete: vi.fn((id: string) => {
        log.push(`complete ${id}`);
        return Promise.resolve({ ok: true as const });
      }),
      cover: vi.fn((picture: File) => {
        log.push(`cover ${String(picture.size)}`);
        return Promise.resolve({ ok: true as const, id: 'i1' });
      }),
    };
  });
  const make = () => new ArticleVideoJob(file, deps, (state) => said.push(state));
  const ARRIVED = { id: 'v1', duration: 61, coverId: 'i1' };

  it('is converted whole before anything of it is sent, and then sent version by version', async () => {
    expect(await make().run()).toEqual(ARRIVED);
    expect(log).toEqual([
      'convert 720p',
      'convert 480p',
      'start {"duration":61,"versions":[{"quality":"720p","width":1280,"height":720,"size":300},{"quality":"480p","width":854,"height":480,"size":100}]}',
      'address v1 720p',
      'send 300',
      'address v1 480p',
      'send 100',
      'complete v1',
      'cover 5',
      'close',
    ]);
    expect(deps.send).toHaveBeenCalledWith(expect.objectContaining(ADDRESS), expect.anything(), expect.anything());
  });

  it('says how far it is, each step from nothing to whole and never backwards', async () => {
    await make().run();
    expect(said[0]).toEqual({ step: 'OPENING', progress: 0 });
    for (const step of ['CONVERTING', 'UPLOADING'] as const) {
      const progress = said.filter((state) => state.step === step).map((state) => state.progress);
      expect(progress[0]).toBe(0);
      expect(progress.at(-1)).toBe(1);
      expect([...progress].sort((a, b) => a - b)).toEqual(progress);
    }
    const [half] = said.filter((state) => state.step === 'CONVERTING' && state.progress > 0);
    expect(half?.progress).toBeCloseTo((0.5 * 1280 * 720) / (1280 * 720 + 854 * 480)); // the larger version takes longer
    expect(said.at(-1)).toMatchObject({ step: 'UPLOADING', duration: 61 });
  });

  it.each([
    [30 * 60 + 0.4, undefined], // a player says 30:00
    [30 * 60 + 1, 'VIDEO_TOO_LONG'],
  ])('lasts half an hour at most: %s seconds', async (duration, failure) => {
    original = { ...original, duration };
    const video = await make().run();
    expect(video?.id).toBe(failure === undefined ? 'v1' : undefined);
    if (failure === undefined) return;
    expect(said.at(-1)).toEqual({ step: 'FAILED', progress: 0, duration: 30 * 60 + 1, failure });
    expect(log).toEqual([]);
  });

  it('says why a browser could not open or convert it, and sends nothing', async () => {
    deps = { ...deps, open: () => Promise.reject(new VideoRefusal('VIDEO_UNREADABLE')) };
    expect(await make().run()).toBeUndefined();
    expect(said.at(-1)).toMatchObject({ step: 'FAILED', failure: 'VIDEO_UNREADABLE' });
    deps = { ...deps, open: () => Promise.resolve({ ...original, convert: () => Promise.reject(new Error('EncodingError')) }) };
    expect(await make().run()).toBeUndefined();
    expect(said.at(-1)).toMatchObject({ step: 'FAILED', failure: 'VIDEO_CONVERSION_FAILED' });
    expect(deps.start).not.toHaveBeenCalled();
  });

  it('goes on where it was when the agent tries again: nothing is converted, announced or sent twice', async () => {
    vi.mocked(deps.send).mockImplementationOnce(() => Promise.resolve()).mockImplementationOnce(() => Promise.reject(new VideoRefusal('VIDEO_UPLOAD_FAILED')));
    const job = make();
    expect(await job.run()).toBeUndefined();
    expect(said.at(-1)).toMatchObject({ step: 'FAILED', failure: 'VIDEO_UPLOAD_FAILED', duration: 61 });
    expect(original.close).not.toHaveBeenCalled(); // what was converted is still there
    log = [];
    expect(await job.run()).toEqual(ARRIVED);
    expect(log).toEqual(['address v1 480p', 'send 100', 'complete v1', 'cover 5', 'close']);
    expect(original.cover).toHaveBeenCalledOnce();
  });

  it('says how many seconds too many a sound lasts, and is not tried again (ADR-0179 §6)', async () => {
    deps = { ...deps, open: () => Promise.reject(new VideoRefusal('AUDIO_TOO_LONG', 12)) };
    expect(await make().run()).toBeUndefined();
    expect(said.at(-1)).toEqual({ step: 'FAILED', progress: 0, failure: 'AUDIO_TOO_LONG', over: 12 });
    expect(canRetryVideo(said.at(-1)!)).toBe(false);
  });

  it('converts again only what was not converted', async () => {
    vi.mocked(original.convert).mockImplementationOnce(() => Promise.resolve(new File(['1'], 'a'))).mockImplementationOnce(() => Promise.reject(new VideoRefusal('VIDEO_NO_SPACE')));
    const job = make();
    await job.run();
    expect(said.at(-1)?.failure).toBe('VIDEO_NO_SPACE');
    expect(await job.run()).toEqual(ARRIVED);
    expect(log.filter((line) => line.startsWith('convert'))).toEqual(['convert 480p']);
    expect(deps.open).toHaveBeenCalledOnce();
  });

  it.each(['start', 'address', 'complete'] as const)('says what the API answers when it refuses (%s)', async (call) => {
    deps = { ...deps, [call]: () => Promise.resolve({ ok: false, code: 'ARTICLE_NOT_ALLOWED' }) };
    expect(await make().run()).toBeUndefined();
    expect(said.at(-1)).toMatchObject({ step: 'FAILED', failure: 'ARTICLE_NOT_ALLOWED' });
  });

  it.each(['start', 'address', 'complete'] as const)('leaves the failure behind as it goes on, before anybody can ask for it twice (%s)', async (call) => {
    const refusing = vi.fn(() => Promise.resolve({ ok: false, code: 'UNKNOWN' }));
    deps = { ...deps, [call]: refusing };
    const job = make();
    await job.run();
    refusing.mockReturnValue(new Promise(() => undefined));
    void job.run();
    await new Promise((resolve) => setTimeout(resolve));
    expect(refusing).toHaveBeenCalledTimes(2);
    expect(said.at(-1)?.step).toBe('UPLOADING');
    expect(said.at(-1)?.failure).toBeUndefined();
  });

  it.each([
    ['address', ['v1 720p', 'v2 720p', 'v2 480p']],
    ['complete', ['v1 720p', 'v1 480p', 'v2 720p', 'v2 480p']],
  ] as const)('starts another when the API no longer knows it, as after a long wait (%s)', async (call, asked) => {
    vi.mocked(deps[call]).mockResolvedValueOnce({ ok: false, code: 'ARTICLE_VIDEO_NOT_FOUND' });
    vi.mocked(deps.start).mockResolvedValueOnce({ ok: true, id: 'v1' }).mockResolvedValueOnce({ ok: true, id: 'v2' });
    const job = make();
    expect(await job.run()).toBeUndefined();
    expect(await job.run()).toMatchObject({ id: 'v2' });
    expect(vi.mocked(deps.address).mock.calls.map(([id, quality]) => `${id} ${quality}`)).toEqual(asked);
  });

  it('only asks again whether it is whole when that answer was lost: the API gives no address for one that is ready', async () => {
    vi.mocked(deps.complete).mockResolvedValueOnce({ ok: false, code: 'UNKNOWN' });
    const job = make();
    expect(await job.run()).toBeUndefined();
    log = [];
    expect(await job.run()).toEqual(ARRIVED);
    expect(log).toEqual(['complete v1', 'cover 5', 'close']);
  });

  it('sends again what did not arrive whole', async () => {
    vi.mocked(deps.complete).mockResolvedValueOnce({ ok: false, code: 'ARTICLE_VIDEO_INCOMPLETE' });
    const job = make();
    expect(await job.run()).toBeUndefined();
    expect(await job.run()).toEqual(ARRIVED);
    expect(vi.mocked(deps.address).mock.calls.map(([id, quality]) => `${id} ${quality}`)).toEqual(['v1 720p', 'v1 480p', 'v1 720p', 'v1 480p']);
  });

  it.each([
    ['none of its first pictures is worth it', () => (original = { ...original, cover: () => Promise.resolve(undefined) })],
    ['the browser could not take it', () => (original = { ...original, cover: () => Promise.reject(new Error('DecodingError')) })],
    ['the API refuses it', () => (deps = { ...deps, cover: () => Promise.resolve({ ok: false, code: 'INVALID_ARTICLE_IMAGE' }) })],
    ['it is lost on its way', () => (deps = { ...deps, cover: () => Promise.reject(new Error('offline')) })],
  ])('gets there without a cover when %s', async (_name, fail) => {
    fail();
    expect(await make().run()).toEqual({ ...ARRIVED, coverId: null });
    expect(said.at(-1)?.failure).toBeUndefined();
  });

  it('is given up while its cover is on its way too', async () => {
    const sending = Promise.withResolvers<{ ok: true; id: string }>();
    deps = { ...deps, cover: vi.fn(() => sending.promise) };
    const job = make();
    const run = job.run();
    await vi.waitFor(() => expect(deps.cover).toHaveBeenCalled());
    job.cancel();
    sending.resolve({ ok: true, id: 'i1' });
    expect(await run).toBeUndefined();
  });

  it('leaves nothing behind when the agent cancels, wherever it was, and says no more', async () => {
    const converting = Promise.withResolvers<File>();
    let signal: AbortSignal | undefined;
    vi.mocked(original.convert).mockImplementation((_version, options) => {
      signal = options.signal;
      return converting.promise;
    });
    const job = make();
    const run = job.run();
    await vi.waitFor(() => expect(original.convert).toHaveBeenCalled());
    const before = said.length;
    job.cancel();
    expect(signal?.aborted).toBe(true);
    converting.reject(new Error('cancelled'));
    expect(await run).toBeUndefined();
    expect(said).toHaveLength(before);
    expect(log).toEqual(['close']);
    expect(deps.start).not.toHaveBeenCalled();
    job.cancel();
    expect(original.close).toHaveBeenCalledOnce();
  });

  it('closes an original that opens after the agent cancelled', async () => {
    const opening = Promise.withResolvers<VideoOriginal>();
    deps = { ...deps, open: () => opening.promise };
    const job = make();
    const run = job.run();
    job.cancel();
    opening.resolve(original);
    expect(await run).toBeUndefined();
    expect(log).toEqual(['close']);
  });

  it('is left behind by whoever gives up on one that failed', async () => {
    vi.mocked(deps.send).mockRejectedValue(new VideoRefusal('VIDEO_UPLOAD_FAILED'));
    const job = make();
    await job.run();
    job.cancel();
    expect(log.at(-1)).toBe('close');
  });
});

describe('a version on its way to the store', () => {
  class FakeRequest {
    static last: FakeRequest;
    status = 0;
    readonly headers: Record<string, string> = {};
    opened: unknown[] = [];
    sent: unknown;
    aborted = false;
    readonly upload: { onprogress?: (event: { loaded: number }) => void } = {};
    onload?: () => void;
    onerror?: () => void;
    onabort?: () => void;
    constructor() {
      FakeRequest.last = this;
    }
    open(...args: unknown[]): void {
      this.opened = args;
    }
    setRequestHeader(name: string, value: string): void {
      this.headers[name] = value;
    }
    send(body: unknown): void {
      this.sent = body;
    }
    abort(): void {
      this.aborted = true;
      this.onabort?.();
    }
    answer(status: number): void {
      this.status = status;
      this.onload?.();
    }
  }
  beforeEach(() => vi.stubGlobal('XMLHttpRequest', FakeRequest));
  afterEach(() => vi.unstubAllGlobals());
  const body = new Blob(['abcd']);
  const address = { method: 'PUT' as const, url: 'https://store.example/v?signed', headers: { 'content-type': 'video/mp4', 'if-none-match': '*' }, expiresAt: '' };

  it('follows its address, whatever service it is of, and says how much was sent', async () => {
    const progress = vi.fn();
    const sent = sendVideoVersion(address, body, { progress, signal: new AbortController().signal });
    const request = FakeRequest.last;
    expect(request.opened).toEqual(['PUT', address.url]);
    expect(request.headers).toEqual(address.headers);
    expect(request.sent).toBe(body);
    request.upload.onprogress?.({ loaded: 3 });
    expect(progress).toHaveBeenLastCalledWith(3);
    request.answer(200);
    await expect(sent).resolves.toBeUndefined();
  });

  it('is there already when the store keeps what it had: an answer was lost, not the version', async () => {
    const sent = sendVideoVersion(address, body, { progress: vi.fn(), signal: new AbortController().signal });
    FakeRequest.last.answer(412);
    await expect(sent).resolves.toBeUndefined();
  });

  it.each([
    ['refuses it', () => FakeRequest.last.answer(403)],
    ['is out of reach', () => FakeRequest.last.onerror?.()],
  ])('did not arrive when the store %s', async (_name, fail) => {
    const sent = sendVideoVersion(address, body, { progress: vi.fn(), signal: new AbortController().signal });
    fail();
    await expect(sent).rejects.toMatchObject({ code: 'VIDEO_UPLOAD_FAILED' });
  });

  it('stops with the agent', async () => {
    const stop = new AbortController();
    const sent = sendVideoVersion(address, body, { progress: vi.fn(), signal: stop.signal });
    stop.abort();
    expect(FakeRequest.last.aborted).toBe(true);
    await expect(sent).rejects.toBeInstanceOf(VideoRefusal);
  });
});
