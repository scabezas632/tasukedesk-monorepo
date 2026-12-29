import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArticleVideoPlayer } from '../article-video.js';
import type { ArticleCaptions, ArticleVideo } from '../generated/models.js';
import { VIDEO_SPEEDS } from '../video-controls.js';
import type { VideoFrame } from '../video-controls.js';
import { FakeVideo } from './fake-video.js';

const version = (quality: '720p' | '480p', width: number, height: number) => ({
  quality,
  width,
  height,
  size: 1_000_000,
  address: { method: 'GET' as const, url: `https://store.example.test/${quality}`, headers: {}, expiresAt: '2027-01-01T00:00:00.000Z' },
});
const VIDEO: ArticleVideo = { id: 'v1', duration: 100, versions: [version('720p', 1280, 720), version('480p', 854, 480)] };

/** What holds the `<video>` and its controls. */
class FakeFrame implements VideoFrame {
  readonly root: { fullscreenElement: unknown } = { fullscreenElement: null };
  private readonly page = new Set<(event: { composedPath(): readonly unknown[] }) => void>();
  readonly ownerDocument = {
    fullscreenEnabled: true,
    exitFullscreen: vi.fn(() => this.becomes(null)),
    addEventListener: (_type: 'pointerdown', listener: (event: { composedPath(): readonly unknown[] }) => void) => void this.page.add(listener),
    removeEventListener: (_type: 'pointerdown', listener: (event: { composedPath(): readonly unknown[] }) => void) => void this.page.delete(listener),
  };
  /** A press on the page, on it or elsewhere. */
  press(...path: unknown[]): void {
    for (const listener of [...this.page]) listener({ composedPath: () => path });
  }
  private readonly heard = new Set<() => void>();
  readonly requestFullscreen = vi.fn(() => this.becomes(this));
  getRootNode = () => this.root;
  addEventListener = (_type: 'fullscreenchange', listener: () => void) => void this.heard.add(listener);
  removeEventListener = (_type: 'fullscreenchange', listener: () => void) => void this.heard.delete(listener);
  becomes(element: unknown): Promise<void> {
    this.root.fullscreenElement = element;
    for (const listener of [...this.heard]) listener();
    return Promise.resolve();
  }
  get listeners(): number {
    return this.heard.size + this.page.size;
  }
}

describe('the controls of the video of an article (ADR-0179 §6)', () => {
  let load: ReturnType<typeof vi.fn<() => Promise<ArticleVideo>>>;
  let changed: ReturnType<typeof vi.fn<() => void>>;
  let player: ArticleVideoPlayer;
  let element: FakeVideo;
  let frame: FakeFrame;

  type Offered = ReadonlyArray<{ readonly language: 'es' | 'en'; readonly id: string }>;
  const make = (captions: Offered = [], audios: Offered = []) =>
    new ArticleVideoPlayer({
      load,
      changed,
      languages: {
        reads: () => 'es',
        original: () => 'es',
        audios: () => audios,
        captions: () => captions,
        loadCaptions: (id): Promise<ArticleCaptions> => Promise.resolve({ cues: [{ start: 1000, end: 2000, text: `${id} <1>` }, { start: 1500, end: 3000, text: `${id} 2` }] }),
      },
    });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('VTTCue', class { constructor(readonly startTime: number, readonly endTime: number, public text: string) {} });
    load = vi.fn<() => Promise<ArticleVideo>>(() => Promise.resolve(VIDEO));
    changed = vi.fn<() => void>();
    player = make();
    element = new FakeVideo();
    frame = new FakeFrame();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const started = async (at = 0): Promise<void> => {
    await player.start();
    player.controls.attach(frame);
    player.attach(element);
    element.plays(at);
  };

  describe('where it is and how it goes on', () => {
    it('says the second it is at and how long it is, and is drawn again as it goes on', async () => {
      await started(10);
      expect([player.time, player.length, player.paused]).toEqual([10, 100, false]);
      changed.mockClear();
      element.moves(11);
      expect([player.time, changed.mock.calls.length]).toEqual([11, 1]);
      element.duration = 100.4; // the file knows better
      expect(player.length).toBe(100.4);
    });

    it('is not drawn again each second for whoever leaves the controls to the browser', async () => {
      await player.start();
      player.attach(element);
      element.plays();
      changed.mockClear();
      element.moves(1);
      element.fire('waiting');
      expect(changed).not.toHaveBeenCalled();
    });

    it('stops and goes on', async () => {
      await started();
      player.toggle();
      expect([player.paused, element.paused]).toEqual([true, true]);
      player.toggle();
      expect([player.paused, element.paused]).toEqual([false, false]);
    });

    it('is taken to a second of it, never out of it', async () => {
      await started();
      player.seek(40);
      expect([player.time, element.currentTime]).toEqual([40, 40]);
      player.seek(-3);
      expect(element.currentTime).toBe(0);
      player.seek(400);
      expect(element.currentTime).toBe(100);
    });

    it('stays where it was, and stopped or not, while another version opens; what the person does meanwhile counts', async () => {
      await started(20);
      player.choose('480p');
      expect([player.time, player.paused, player.waiting]).toEqual([20, false, true]);
      player.seek(30);
      player.toggle();
      expect([player.time, player.paused, player.waiting]).toEqual([30, true, false]);
      element.fire('loadedmetadata');
      expect([element.currentTime, element.paused]).toEqual([30, true]);
    });

    it('says that it waits, only while it should be playing', async () => {
      await started();
      expect(player.waiting).toBe(false);
      element.fire('waiting');
      expect(player.waiting).toBe(true);
      element.fire('playing');
      expect(player.waiting).toBe(false);
      element.fire('waiting');
      element.pause();
      expect(player.waiting).toBe(false);
    });

    it('goes at the speed that is chosen, also in another version and in another `<video>`', async () => {
      expect(VIDEO_SPEEDS).toContain(1);
      await started();
      player.setSpeed(1.5);
      expect([player.speed, element.playbackRate]).toEqual([1.5, 1.5]);
      player.choose('480p');
      expect(element.playbackRate).toBe(1.5);
      const again = new FakeVideo();
      player.attach(again);
      expect([again.playbackRate, player.speed]).toEqual([1.5, 1.5]);
    });
  });

  describe('its sound', () => {
    it('is as loud as it is told, and turns on again when it is raised', async () => {
      await started();
      player.controls.setVolume(0.4);
      expect([element.volume, element.muted]).toEqual([0.4, false]);
      player.controls.toggleMuted();
      expect([player.controls.muted, element.muted, element.volume]).toEqual([true, true, 0.4]);
      player.controls.setVolume(0.6);
      expect([player.controls.muted, element.muted, element.volume]).toEqual([false, false, 0.6]);
      player.controls.setVolume(0);
      expect(player.controls.muted).toBe(true);
      player.controls.toggleMuted();
      expect([element.muted, element.volume]).toEqual([false, 0.5]); // heard, or the button would do nothing
    });

    it('is the same in another `<video>`, and follows who changes it elsewhere', async () => {
      await started();
      player.controls.setVolume(0.3);
      const again = new FakeVideo();
      player.attach(again);
      expect(again.volume).toBe(0.3);
      changed.mockClear();
      Object.assign(again, { volume: 0.8, muted: true });
      again.fire('volumechange');
      expect([player.controls.volume, player.controls.muted, changed.mock.calls.length]).toEqual([0.8, true, 1]);
    });
  });

  describe('when they are seen', () => {
    it('hide by themselves while it plays, and come back when the mouse moves', async () => {
      await started();
      expect(player.controls.shown).toBe(true);
      vi.advanceTimersByTime(2000);
      player.controls.moved('mouse');
      vi.advanceTimersByTime(2000);
      expect(player.controls.shown).toBe(true);
      changed.mockClear();
      vi.advanceTimersByTime(1000);
      expect([player.controls.shown, changed.mock.calls.length]).toEqual([false, 1]);
      player.controls.moved('mouse');
      player.controls.moved('mouse');
      expect([player.controls.shown, changed.mock.calls.length]).toEqual([true, 2]);
      player.controls.left('mouse');
      expect(player.controls.shown).toBe(false);
    });

    it('stay while it is stopped, while its menu is open and while the keyboard is in them', async () => {
      await started();
      player.toggle();
      vi.advanceTimersByTime(9000);
      player.controls.left('mouse');
      expect(player.controls.shown).toBe(true);
      player.toggle();
      player.controls.open('MAIN');
      vi.advanceTimersByTime(9000);
      expect(player.controls.shown).toBe(true);
      player.controls.close();
      player.controls.hold(true);
      vi.advanceTimersByTime(9000);
      expect(player.controls.shown).toBe(true);
      player.controls.hold(false);
      vi.advanceTimersByTime(3000);
      expect(player.controls.shown).toBe(false);
    });

    it('a click on the picture stops it or goes on; a finger only shows them or hides them', async () => {
      await started();
      player.controls.moved('mouse');
      player.controls.pressed();
      expect(player.paused).toBe(true);
      player.controls.pressed();
      expect(player.paused).toBe(false);
      player.controls.moved('touch');
      player.controls.pressed();
      expect([player.controls.shown, player.paused]).toEqual([false, false]);
      player.controls.moved('touch');
      player.controls.pressed();
      expect([player.controls.shown, player.paused]).toEqual([true, false]);
      player.controls.left('touch'); // a finger always leaves
      expect(player.controls.shown).toBe(true);
    });

    it('a press on the picture only closes the menu that is open, and so does one elsewhere in the page', async () => {
      await started();
      player.controls.open('QUALITY');
      player.controls.pressed();
      expect([player.controls.menu, player.paused]).toEqual([undefined, false]);
      player.controls.open('QUALITY');
      frame.press('a button of it', frame, 'the page');
      expect(player.controls.menu).toBe('QUALITY');
      frame.press('the page');
      expect(player.controls.menu).toBeUndefined();
    });
  });

  describe('in the whole screen', () => {
    it('goes in and out with its controls, and knows when the person leaves with Escape', async () => {
      await started();
      expect([player.controls.canFill, player.controls.full]).toEqual([true, false]);
      player.controls.toggleFull();
      expect([frame.requestFullscreen.mock.calls.length, player.controls.full]).toEqual([1, true]);
      player.controls.toggleFull();
      expect([frame.ownerDocument.exitFullscreen.mock.calls.length, player.controls.full]).toEqual([1, false]);
      player.controls.left('mouse'); // the picture moved from under it
      await frame.becomes(frame);
      expect(player.controls.shown).toBe(true); // and they are seen where they are now
      await frame.becomes(null);
      expect(player.controls.full).toBe(false);
    });

    it('is that of the `<video>` where a page may fill the screen with nothing else, whose subtitles the browser draws', async () => {
      player = make([{ language: 'es', id: 'c-es' }]);
      const tracks: Array<{ mode: string }> = [];
      const enter = vi.fn(() => element.fire('webkitbeginfullscreen'));
      element = Object.assign(new FakeVideo(), {
        webkitEnterFullscreen: enter,
        addTextTrack: () => {
          const track = { mode: 'disabled' as const, addCue: () => undefined, removeCue: () => undefined };
          tracks.push(track);
          return track;
        },
      });
      frame.ownerDocument.fullscreenEnabled = false;
      await started(1.2);
      player.captions.choose('es');
      await vi.advanceTimersByTimeAsync(0);
      expect([player.controls.canFill, tracks[0]?.mode, player.captions.lines]).toEqual([true, 'hidden', ['c-es <1>']]);
      player.controls.toggleFull();
      expect([enter.mock.calls.length, frame.requestFullscreen.mock.calls.length, tracks[0]?.mode, player.captions.lines]).toEqual([1, 0, 'showing', []]);
      element.fire('webkitendfullscreen');
      expect([tracks[0]?.mode, player.captions.lines]).toEqual(['hidden', ['c-es <1>']]);
    });

    it('is not offered where neither can be', async () => {
      frame.ownerDocument.fullscreenEnabled = false;
      await started();
      expect(player.controls.canFill).toBe(false);
      expect(player.controls.key('f', 'PICTURE')).toBe(false);
    });
  });

  describe('what there is to choose', () => {
    /** The names of each list, with the one that is chosen marked. */
    const offered = () => player.choices.map(({ menu, options }) => [menu, options.map((option) => `${option.chosen ? '• ' : ''}${option.kind === 'QUALITY' ? option.version.quality : option.kind === 'LANGUAGE' ? option.language : option.kind === 'SPEED' ? option.speed : option.kind}`)]);

    it('is every list with more than one thing in it, and always the speed', async () => {
      const speeds = ['SPEED', ['0.5', '0.75', '• 1', '1.25', '1.5', '2']];
      await started();
      expect(offered()).toEqual([['QUALITY', ['• AUTOMATIC', '720p', '480p']], speeds]);
      load.mockResolvedValue({ ...VIDEO, versions: VIDEO.versions.slice(0, 1) });
      player = make([{ language: 'en', id: 'c-en' }, { language: 'es', id: 'c-es' }], [{ language: 'en', id: 'a-en' }]);
      element = new FakeVideo();
      await started();
      expect(offered()).toEqual([['SUBTITLES', ['• NONE', 'es', 'en']], ['AUDIO', ['• es', 'en']], speeds]);
    });

    it('is chosen there', async () => {
      player = make([{ language: 'en', id: 'c-en' }], [{ language: 'en', id: 'a-en' }]);
      await started();
      const last = (menu: string) => player.choices.find((choice) => choice.menu === menu)?.options.at(-1)?.choose();
      for (const menu of ['QUALITY', 'SUBTITLES', 'SPEED', 'AUDIO']) last(menu);
      await vi.advanceTimersByTimeAsync(0);
      expect([player.choice, player.captions.language, player.speed, player.audio]).toEqual(['480p', 'en', 2, 'en']);
    });
  });

  describe('with the keyboard', () => {
    it('on the picture: goes on or stops, moves five seconds and changes how loud it is', async () => {
      await started(50);
      expect([' ', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowDown'].map((key) => player.controls.key(key, 'PICTURE'))).toEqual([true, true, true, true, true]);
      expect([player.paused, player.time, player.controls.volume]).toEqual([true, 55, 0.9]);
      expect(['Tab', 'Enter', 'a'].map((key) => player.controls.key(key, 'PICTURE'))).toEqual([false, false, false]);
    });

    it('on the line of the time the arrows move it, and the rest of the controls keep theirs', async () => {
      await started(50);
      expect(['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].map((key) => player.controls.key(key, 'TIME'))).toEqual([true, true, true, true, true]);
      expect([player.time, player.controls.volume]).toEqual([55, 1]);
      expect([' ', 'ArrowRight', 'ArrowUp'].map((key) => player.controls.key(key, 'OTHER'))).toEqual([false, false, false]);
      expect(player.paused).toBe(false);
    });

    it('anywhere in it: the letters of the players people know', async () => {
      player = make([{ language: 'en', id: 'c-en' }]);
      await started();
      expect(['k', 'm', 'c', 'F'].map((key) => player.controls.key(key, 'OTHER'))).toEqual([true, true, true, true]);
      expect([player.paused, player.controls.muted, player.captions.language, player.controls.full]).toEqual([true, true, 'en', true]);
    });

    it('shows them, and Escape closes the menu before anything else', async () => {
      await started();
      player.controls.left('mouse');
      player.controls.key('Shift', 'PICTURE');
      expect(player.controls.shown).toBe(true);
      player.controls.open('SPEED');
      expect([player.controls.key('Escape', 'OTHER'), player.controls.menu]).toEqual([true, undefined]);
      expect(player.controls.key('Escape', 'OTHER')).toBe(false);
    });
  });

  describe('its subtitles', () => {
    beforeEach(() => void (player = make([{ language: 'es', id: 'c-es' }, { language: 'en', id: 'c-en' }])));

    it('are turned on in the language of who watches it, and off; and then on in the one that was', async () => {
      await started();
      player.captions.toggle();
      expect(player.captions.language).toBe('es');
      player.captions.choose('en');
      player.captions.toggle();
      expect(player.captions.language).toBeUndefined();
      player.captions.toggle();
      expect(player.captions.language).toBe('en');
    });

    it('say what is said at each second, as it was written', async () => {
      await started();
      player.captions.choose('es');
      await vi.advanceTimersByTimeAsync(0);
      const at = (seconds: number) => {
        element.moves(seconds);
        return player.captions.lines;
      };
      expect([at(0.9), at(1), at(1.6), at(2), at(3)]).toEqual([[], ['c-es <1>'], ['c-es <1>', 'c-es 2'], ['c-es 2'], []]);
      element.moves(2);
      player.captions.correct('es', 1, 'otra & cosa');
      expect(player.captions.lines).toEqual(['otra & cosa']);
      player.captions.choose(undefined);
      expect(player.captions.lines).toEqual([]);
    });
  });

  it('are let go with the video', async () => {
    await started();
    player.controls.open('MAIN');
    player.stop();
    expect([player.controls.menu, element.listeners]).toEqual([undefined, 0]);
    player.controls.attach(undefined);
    expect(frame.listeners).toBe(0);
    changed.mockClear();
    vi.advanceTimersByTime(9000);
    expect(changed).not.toHaveBeenCalled();
  });
});
