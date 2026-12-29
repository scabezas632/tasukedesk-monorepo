import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArticleVideoPlayer, articleVideoLabel } from '../article-video.js';
import type { ConnectionHint, VideoElement } from '../article-video.js';
import type { ArticleLanguage } from '../article-languages.js';
import type { ArticleCaptions, ArticleVideo, ArticleVideoVersion } from '../generated/models.js';

const address = (path: string) => ({ method: 'GET' as const, url: `https://store.example.test/${path}`, headers: {}, expiresAt: '2026-12-25T10:00:00.000Z' });
/** 100 seconds: a version of 62.5 MB is one of 5 Mbps. */
const version = (quality: ArticleVideoVersion['quality'], width: number, height: number, megabits: number, given = 'first'): ArticleVideoVersion => ({ quality, width, height, size: megabits * 12_500_000, address: address(`${quality}?${given}`) });
const videoOf = (given = 'first'): ArticleVideo => ({ id: 'v1', duration: 100, versions: [version('480p', 854, 480, 1, given), version('1080p', 1920, 1080, 5, given), version('720p', 1280, 720, 2.5, given)] });

/** What a `<video>` does with what it is told, as the HTML standard says: a new address stops it, at its usual speed and at the start. */
class FakeVideo implements VideoElement {
  paused = true;
  currentTime = 0;
  playbackRate = 1;
  error: unknown = null;
  refuses = false;
  /** The language of each of its tracks. */
  readonly tracks: string[] = [];
  readonly textTracks = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  private address = '';
  private readonly heard = new Map<string, Set<() => void>>();

  get src(): string {
    return this.address;
  }
  set src(url: string) {
    [this.address, this.paused, this.currentTime, this.playbackRate, this.error] = [url, true, 0, 1, null];
  }
  play(): Promise<void> {
    if (this.refuses) return Promise.reject(new Error('NotAllowedError'));
    this.paused = false;
    this.fire('play');
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
    this.fire('pause');
  }
  load(): void {
    this.src = '';
  }
  removeAttribute(): void {
    this.address = '';
  }
  addTextTrack(_kind: 'subtitles', _label: string, language: string) {
    this.tracks.push(language);
    return { mode: 'disabled' as const, addCue: () => undefined, removeCue: () => undefined };
  }
  addEventListener(type: string, listener: () => void): void {
    this.heard.set(type, (this.heard.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: () => void): void {
    this.heard.get(type)?.delete(listener);
  }
  fire(type: string): void {
    for (const listener of [...(this.heard.get(type) ?? [])]) listener();
  }
  /** Its address stopped working. Chrome stops a video that played, and says so after the error; at times it is already stopped when it says the error. */
  fails(stopped: 'before' | 'after' = 'after'): void {
    const played = !this.paused;
    this.error = { code: 4 };
    if (stopped === 'before') this.paused = true;
    this.fire('error');
    if (played) this.pause();
  }
  get listeners(): number {
    return [...this.heard.values()].reduce((all, some) => all + some.size, 0);
  }
  /** Its data arrived and it plays, `at` that second. */
  plays(at = this.currentTime): void {
    this.fire('loadedmetadata');
    this.fire('playing');
    this.moves(at);
  }
  moves(at: number): void {
    this.currentTime = at;
    this.fire('timeupdate');
  }
  seeks(at: number): void {
    this.currentTime = at;
    this.fire('seeking');
  }
}

describe('the player of the videos of an article (ADR-0170 §1)', () => {
  let load: ReturnType<typeof vi.fn<() => Promise<ArticleVideo>>>;
  let changed: ReturnType<typeof vi.fn<() => void>>;
  let connection: ConnectionHint | undefined;
  let player: ArticleVideoPlayer;
  let element: FakeVideo;

  beforeEach(() => {
    vi.useFakeTimers();
    load = vi.fn<() => Promise<ArticleVideo>>(() => Promise.resolve(videoOf()));
    changed = vi.fn<() => void>();
    connection = undefined;
    player = new ArticleVideoPlayer({ load, changed, connection: () => connection });
    element = new FakeVideo();
  });
  afterEach(() => void vi.useRealTimers());

  /** The person pressed the video, and it plays. */
  const started = async (at = 0): Promise<void> => {
    await player.start();
    player.attach(element);
    element.plays(at);
  };
  const shown = () => ({ playing: player.playing?.quality, at: element.currentTime, paused: element.paused });

  it('asks for nothing until the person wants to watch it, and then plays it', async () => {
    expect([player.state, load.mock.calls.length]).toEqual(['IDLE', 0]);
    const starting = player.start();
    expect(player.state).toBe('LOADING');
    void player.start();
    await starting;
    expect([player.state, load.mock.calls.length, changed.mock.calls.length]).toEqual(['READY', 1, 2]);
    expect(player.versions.map(articleVideoLabel)).toEqual(['1080p', '720p', '480p']);
    player.attach(element);
    player.attach(element);
    expect([element.src, element.paused]).toEqual(['https://store.example.test/720p?first', false]);
  });

  it.each<[string, ConnectionHint | undefined, string]>([
    ['nothing', undefined, '720p'],
    ['nothing of its speed', { saveData: false }, '720p'],
    ['a fast one', { downlink: 10 }, '1080p'],
    ['one that is just enough', { downlink: 7.5 }, '1080p'],
    ['one that is not quite', { downlink: 7.4 }, '720p'],
    ['a slow one', { downlink: 0.4 }, '480p'],
    ['a fast one that saves data', { downlink: 10, saveData: true }, '480p'],
  ])('starts with the version that fits the connection: the browser says %s', async (_name, given, expected) => {
    connection = given;
    await started();
    expect([player.choice, player.playing?.quality]).toEqual(['AUTO', expected]);
  });

  it('takes the word of the browser when nobody else says how the connection is', async () => {
    vi.stubGlobal('navigator', { connection: { downlink: 10 } });
    player = new ArticleVideoPlayer({ load, changed });
    await player.start();
    vi.stubGlobal('navigator', undefined);
    const nowhere = new ArticleVideoPlayer({ load, changed });
    await nowhere.start();
    vi.unstubAllGlobals();
    expect([player.playing?.quality, nowhere.playing?.quality]).toEqual(['1080p', '720p']);
  });

  it('names a version by its shorter side, which may be less than its quality', () => {
    expect([version('1080p', 1600, 900, 1), version('720p', 720, 1280, 1), version('480p', 640, 360, 1)].map(articleVideoLabel)).toEqual(['900p', '720p', '360p']);
  });

  it('takes one of two versions, and the only one there is', async () => {
    for (const [versions, expected] of [[videoOf().versions.slice(0, 1), '480p'], [videoOf().versions.filter(({ quality }) => quality !== '1080p'), '720p']] as const) {
      load.mockResolvedValueOnce({ ...videoOf(), versions: [...versions] });
      player.stop();
      await player.start();
      expect(player.playing?.quality).toBe(expected);
    }
  });

  describe('when it freezes', () => {
    it('goes on with a lighter version at the same second, as it was playing', async () => {
      await started(40);
      element.playbackRate = 1.5;
      element.fire('waiting');
      vi.advanceTimersByTime(2999);
      expect(player.playing?.quality).toBe('720p');
      vi.advanceTimersByTime(1);
      expect(element.src).toContain('480p');
      element.fire('loadedmetadata');
      expect({ ...shown(), rate: element.playbackRate }).toEqual({ playing: '480p', at: 40, paused: false, rate: 1.5 });
      expect([player.choice, load.mock.calls.length]).toEqual(['AUTO', 1]);
      element.plays(41);
      element.fire('waiting');
      vi.advanceTimersByTime(60_000);
      expect(player.playing?.quality).toBe('480p'); // there is none lighter
    });

    it('waits while the first seconds arrive as it does in the middle', async () => {
      connection = { downlink: 10 };
      await player.start();
      player.attach(element);
      element.fire('waiting');
      vi.advanceTimersByTime(3000);
      expect(player.playing?.quality).toBe('720p');
      element.fire('waiting');
      vi.advanceTimersByTime(3000);
      expect(player.playing?.quality).toBe('480p');
    });

    it.each<[string, (video: FakeVideo) => void]>([
      ['it went on', (video) => video.fire('playing')],
      ['the person paused it', (video) => video.pause()],
      ['the person looks for another second', (video) => video.seeks(70)],
    ])('stays with the one it has when %s', async (_name, act) => {
      await started(40);
      element.fire('waiting');
      vi.advanceTimersByTime(2000);
      act(element);
      vi.advanceTimersByTime(2000);
      expect(player.playing?.quality).toBe('720p');
    });

    it('goes on at the second the person looked for, if it freezes there', async () => {
      await started(40);
      element.seeks(70);
      element.fire('waiting');
      vi.advanceTimersByTime(3000);
      element.fire('loadedmetadata');
      expect(shown()).toEqual({ playing: '480p', at: 70, paused: false });
    });
  });

  describe('when the person chooses', () => {
    it('changes at the same second, paused if it was, and never by itself again', async () => {
      await started(12);
      element.pause();
      player.choose('1080p');
      element.fire('loadedmetadata');
      expect([player.choice, shown()]).toEqual(['1080p', { playing: '1080p', at: 12, paused: true }]);
      await element.play();
      element.plays();
      element.fire('waiting');
      vi.advanceTimersByTime(60_000);
      expect(player.playing?.quality).toBe('1080p');
    });

    it('leaves alone what already plays, and «Automática» chooses by the connection again', async () => {
      await started(12);
      const before = element.src;
      player.choose('720p');
      expect([player.choice, element.src, element.currentTime]).toEqual(['720p', before, 12]);
      connection = { downlink: 10 };
      player.choose('AUTO');
      expect([player.choice, player.playing?.quality]).toEqual(['AUTO', '1080p']);
    });
  });

  describe('when an address no longer works', () => {
    it('asks for another and goes on where it was, in the same version', async () => {
      connection = { downlink: 10 };
      await started(3700);
      load.mockResolvedValue(videoOf('second'));
      connection = { downlink: 0.4 };
      element.fire('error');
      await vi.advanceTimersByTimeAsync(0);
      expect([player.state, element.src]).toEqual(['READY', 'https://store.example.test/1080p?second']);
      element.fire('loadedmetadata');
      expect(shown()).toEqual({ playing: '1080p', at: 3700, paused: false });
      element.plays(3800);
      element.fire('error');
      await vi.advanceTimersByTimeAsync(0);
      expect([player.state, load.mock.calls.length]).toEqual(['READY', 3]);
    });

    it.each(['before', 'after'] as const)('goes on playing though the browser stopped it %s it said the error', async (stopped) => {
      await started(50);
      load.mockResolvedValue(videoOf('second'));
      element.fails(stopped);
      await vi.advanceTimersByTimeAsync(0);
      element.fire('loadedmetadata');
      expect(shown()).toMatchObject({ at: 50, paused: false });
    });

    it('stays stopped when the person had stopped it', async () => {
      await started(50);
      element.pause();
      load.mockResolvedValue(videoOf('second'));
      element.fails();
      await vi.advanceTimersByTimeAsync(0);
      element.fire('loadedmetadata');
      expect([element.src.endsWith('second'), shown()]).toEqual([true, expect.objectContaining({ at: 50, paused: true })]);
    });

    it('says so when the new one does not work either, and starts again there when the person asks', async () => {
      await started(50);
      element.fire('error');
      await vi.advanceTimersByTimeAsync(0);
      element.fire('error');
      await vi.advanceTimersByTimeAsync(0);
      expect([player.state, player.failure, load.mock.calls.length]).toEqual(['FAILED', undefined, 2]);
      player.attach(undefined);
      const another = new FakeVideo();
      await player.start();
      player.attach(another);
      another.fire('loadedmetadata');
      expect([player.state, another.currentTime, another.paused]).toEqual(['READY', 50, false]);
    });

    it('says why when the API gives none', async () => {
      const refusal = new Error('ARTICLE_VIDEO_NOT_FOUND');
      load.mockRejectedValueOnce(refusal);
      await player.start();
      expect([player.state, player.failure]).toEqual(['FAILED', refusal]);
      await player.start();
      expect([player.state, player.failure]).toEqual(['READY', undefined]);
    });
  });

  it('waits for the person when the browser does not let it play by itself', async () => {
    element.refuses = true;
    await player.start();
    player.attach(element);
    await vi.advanceTimersByTimeAsync(0);
    expect([player.state, element.paused]).toEqual(['READY', true]);
  });

  it('waits stopped at the same second when what it was drawn in goes away and comes back', async () => {
    await started(40);
    const { attach } = player;
    attach(undefined);
    expect([element.src, element.listeners, player.state]).toEqual(['', 0, 'READY']);
    const again = new FakeVideo();
    attach(again);
    again.fire('loadedmetadata');
    expect([again.src, again.currentTime, again.paused]).toEqual(['https://store.example.test/720p?first', 40, true]);
  });

  describe('with subtitles (ADR-0179 §6)', () => {
    let read: ReturnType<typeof vi.fn<(id: string) => Promise<ArticleCaptions>>>;
    const make = (reads: ArticleLanguage) => {
      read = vi.fn<(id: string) => Promise<ArticleCaptions>>(() => Promise.resolve({ cues: [] }));
      const offered = [{ language: 'en' as const, id: 'c1' }];
      player = new ArticleVideoPlayer({ load, changed, connection: () => connection, languages: { reads: () => reads, original: () => 'es', audios: () => [], captions: () => offered, loadCaptions: read } });
    };

    it('knows which ones begin on when it is drawn, and asks for nothing of them before', async () => {
      make('en');
      expect(player.captions.language).toBeUndefined();
      await player.start();
      expect([player.captions.language, read.mock.calls.length]).toEqual(['en', 0]);
      player.attach(element);
      expect([element.tracks, read.mock.calls]).toEqual([['en'], [['c1']]]);
    });

    it('keeps the tracks of its `<video>` in another version, and gives them to the next one', async () => {
      make('es');
      await started(10);
      player.choose('480p');
      expect(element.tracks).toEqual(['en']);
      player.attach(undefined);
      expect(element.textTracks.removeEventListener).toHaveBeenCalledOnce();
      const again = new FakeVideo();
      player.attach(again);
      expect(again.tracks).toEqual(['en']);
    });

    it('goes on with the ones the person chose when it is watched again, and with none it was not told of', async () => {
      make('es');
      await started();
      player.captions.choose('en');
      player.stop();
      await started();
      expect(player.captions.language).toBe('en');
      const without = new ArticleVideoPlayer({ load, changed });
      await without.start();
      without.attach(new FakeVideo());
      expect(without.captions.language).toBeUndefined();
    });
  });

  describe('heard in another language (ADR-0179 §6)', () => {
    /** What was asked for and did not arrive yet, by the id of its sound: the original has none. */
    let arrives: Map<string | undefined, { readonly give: () => Promise<void>; readonly refuse: (error: Error) => Promise<void> }>;
    let asked: Array<string | undefined>;
    let reads: ArticleLanguage;
    let audios: Array<{ language: ArticleLanguage; id: string }>;
    let captioned: ArticleLanguage[];
    const settled = () => vi.advanceTimersByTimeAsync(0);
    beforeEach(() => {
      [arrives, asked, reads, audios, captioned] = [new Map(), [], 'es', [{ language: 'en', id: 'a-en' }], []];
      const ask = (audioId: string | undefined): Promise<ArticleVideo> =>
        new Promise((resolve, reject) => {
          asked.push(audioId);
          arrives.set(audioId, {
            give: () => (resolve(videoOf(audioId ?? 'original')), settled().then(() => undefined)),
            refuse: (error) => (reject(error), settled().then(() => undefined)),
          });
        });
      player = new ArticleVideoPlayer({
        load: ask,
        changed,
        connection: () => connection,
        languages: { reads: () => reads, original: () => 'es', audios: () => audios, captions: () => captioned.map((language) => ({ language, id: `c-${language}` })), loadCaptions: () => Promise.resolve({ cues: [] }) },
      });
    });
    const arrived = (audioId?: string) => arrives.get(audioId)?.give();
    const playing = async (audioId?: string, at = 0) => {
      void player.start();
      await arrived(audioId);
      player.attach(element);
      element.plays(at);
    };
    const heard = () => ({ audio: player.audio, src: element.src.replace('https://store.example.test/', ''), at: element.currentTime, paused: element.paused, captions: player.captions.language });

    it.each<[string, ArticleLanguage, ArticleLanguage[], ArticleLanguage[], { audio: ArticleLanguage; id: string | undefined; captions: ArticleLanguage | undefined }]>([
      ['has its own sound', 'en', ['en'], ['en', 'es'], { audio: 'en', id: 'a-en', captions: undefined }],
      ['has only subtitles', 'en', [], ['en', 'es'], { audio: 'es', id: undefined, captions: 'en' }],
      ['has nothing', 'en', [], ['es'], { audio: 'es', id: undefined, captions: undefined }],
      ['is the one of the video', 'es', ['en'], ['en', 'es'], { audio: 'es', id: undefined, captions: undefined }],
    ])('begins as suits a reader whose language %s', async (_name, language, sounds, subtitles, { audio, id, captions }) => {
      [reads, audios, captioned] = [language, sounds.map((one) => ({ language: one, id: `a-${one}` })), subtitles];
      await playing(id);
      expect([player.audio, asked, player.captions.language]).toEqual([audio, [id], captions]);
    });

    it('goes on playing until the other sound arrives, and then at that second, in the same version', async () => {
      connection = { downlink: 10 };
      await playing(undefined, 12);
      connection = { downlink: 0.4 };
      element.playbackRate = 1.5;
      player.chooseAudio('en');
      element.moves(14);
      expect(heard()).toMatchObject({ audio: 'en', src: '1080p?original', at: 14, paused: false });
      element.currentTime = 14.2;
      await arrived('a-en');
      element.fire('loadedmetadata');
      expect({ ...heard(), rate: element.playbackRate }).toEqual({ audio: 'en', src: '1080p?a-en', at: 14.2, paused: false, captions: undefined, rate: 1.5 });
      expect(asked).toEqual([undefined, 'a-en']);
    });

    it('stays paused if it was paused meanwhile', async () => {
      await playing(undefined, 12);
      player.chooseAudio('en');
      element.pause();
      await arrived('a-en');
      element.fire('loadedmetadata');
      expect(heard()).toMatchObject({ src: '720p?a-en', at: 12, paused: true });
    });

    it('goes on with what is heard when the other does not arrive, says so, and may be asked again', async () => {
      captioned = ['en'];
      await playing(undefined, 12);
      player.chooseAudio('en');
      const refusal = new Error('ARTICLE_VIDEO_NOT_FOUND');
      await arrives.get('a-en')?.refuse(refusal);
      expect([player.state, player.audioFailure, heard()]).toEqual(['READY', refusal, { audio: 'es', src: '720p?original', at: 12, paused: false, captions: undefined }]);
      player.chooseAudio('en');
      expect(player.audioFailure).toBeUndefined();
      await arrived('a-en');
      expect(heard()).toMatchObject({ audio: 'en', src: '720p?a-en' });
    });

    it('stays with the first one when the person goes back before the other arrives', async () => {
      await playing(undefined, 12);
      player.chooseAudio('en');
      player.chooseAudio('es');
      await arrived('a-en');
      expect([heard(), asked]).toEqual([{ audio: 'es', src: '720p?original', at: 12, paused: false, captions: undefined }, [undefined, 'a-en']]);
    });

    it('turns on the subtitles of who no longer hears their language, unless they chose', async () => {
      [reads, captioned] = ['en', ['en']];
      await playing('a-en');
      player.chooseAudio('es');
      expect(player.captions.language).toBeUndefined();
      await arrived();
      expect(player.captions.language).toBe('en');
      player.captions.choose(undefined);
      player.chooseAudio('en');
      await arrived('a-en');
      player.chooseAudio('es');
      await arrived();
      expect(player.captions.language).toBeUndefined();
    });

    it('follows who reads another language, until they choose', async () => {
      await playing(undefined, 12);
      reads = 'en';
      player.suit();
      await arrived('a-en');
      expect(heard()).toMatchObject({ audio: 'en', src: '720p?a-en' });
      player.chooseAudio('es');
      await arrived();
      player.suit();
      expect([player.audio, asked]).toEqual(['es', [undefined, 'a-en', undefined]]);
      player.stop();
      await playing();
      expect(player.audio).toBe('es');
    });

    it('says which languages it may be heard in', () => {
      expect(player.audios).toEqual(['es', 'en']);
      audios = [];
      expect(player.audios).toEqual(['es']);
    });

    it('asks for nothing before it is watched, nor for what is there already', async () => {
      reads = 'en';
      player.suit();
      expect([asked, player.audio]).toEqual([[], undefined]);
      await playing('a-en');
      player.suit();
      player.chooseAudio('en');
      expect(asked).toEqual(['a-en']);
    });

    it('takes the sound that is there now when another was put in its place, and the first one when it was taken away', async () => {
      reads = 'en';
      await playing('a-en', 12);
      audios = [{ language: 'en', id: 'a-new' }];
      player.suit();
      await arrived('a-new');
      expect(heard()).toMatchObject({ audio: 'en', src: '720p?a-new' });
      player.chooseAudio('es');
      player.chooseAudio('en');
      audios = [];
      player.suit();
      await arrived();
      expect(heard()).toMatchObject({ audio: 'es', src: '720p?original' });
    });

    it('asks again for the one that is heard when its address no longer works', async () => {
      reads = 'en';
      await playing('a-en', 40);
      element.fire('error');
      element.currentTime = 0;
      player.suit();
      expect(asked).toEqual(['a-en', 'a-en']);
      await arrived('a-en');
      element.fire('loadedmetadata');
      expect(heard()).toMatchObject({ audio: 'en', at: 40, paused: false });
    });

    it.each<[string, (video: FakeVideo) => void]>([
      ['before', (video) => (video.fire('error'), player.chooseAudio('en'))],
      ['after', (video) => (player.chooseAudio('en'), video.fire('error'))],
    ])('says that it failed when an address stopped working %s another was chosen, and that one does not arrive', async (_name, act) => {
      await playing(undefined, 40);
      act(element);
      const refusal = new Error('ARTICLE_VIDEO_NOT_FOUND');
      await arrives.get('a-en')?.refuse(refusal);
      expect([player.state, player.failure]).toEqual(['FAILED', refusal]);
    });

    it('is loading once, whatever is chosen meanwhile', async () => {
      void player.start();
      player.chooseAudio('en');
      await arrived();
      expect(player.state).toBe('LOADING');
      await arrived('a-en');
      expect([player.state, player.audio, player.playing?.address.url]).toEqual(['READY', 'en', 'https://store.example.test/720p?a-en']);
    });
  });

  it('lets go of everything when it is left, whatever arrives later', async () => {
    await started(40);
    element.fire('waiting');
    player.stop();
    vi.advanceTimersByTime(60_000);
    expect({ state: player.state, playing: player.playing, src: element.src, paused: element.paused, listeners: element.listeners }).toEqual({ state: 'IDLE', playing: undefined, src: '', paused: true, listeners: 0 });
    const late = player.start();
    player.stop();
    await late;
    expect(player.state).toBe('IDLE');
    await started();
    expect(shown()).toEqual({ playing: '720p', at: 0, paused: false });
  });
});
