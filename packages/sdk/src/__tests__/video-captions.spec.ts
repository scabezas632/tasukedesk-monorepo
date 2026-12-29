import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleLanguage } from '../article-languages.js';
import type { ArticleCaptions, OfferedCaptions } from '../generated/models.js';
import { VideoCaptions } from '../video-captions.js';
import type { CaptionedElement, CaptionTrack } from '../video-captions.js';

class FakeCue {
  constructor(
    readonly startTime: number,
    readonly endTime: number,
    public text: string,
  ) {}
}

/** What a `<video>` does with its tracks: one that is added starts off and stays, and every change of what is on is told, also those of the page. */
class FakeElement implements CaptionedElement {
  readonly tracks: Array<CaptionTrack & { readonly label: string; readonly language: string; readonly cues: object[] }> = [];
  private readonly heard = new Set<() => void>();
  readonly textTracks = {
    addEventListener: (_type: 'change', listener: () => void) => void this.heard.add(listener),
    removeEventListener: (_type: 'change', listener: () => void) => void this.heard.delete(listener),
  };
  addTextTrack(_kind: 'subtitles', label: string, language: string): CaptionTrack {
    const cues: object[] = [];
    const track = { mode: 'disabled' as CaptionTrack['mode'], label, language, cues, addCue: (cue: object) => void cues.push(cue), removeCue: (cue: object) => void cues.splice(cues.indexOf(cue), 1) };
    this.tracks.push(track);
    return track;
  }
  /** Somebody used the menu of the browser. */
  turns(language: string | undefined): void {
    for (const track of this.tracks) track.mode = track.language === language ? 'showing' : 'disabled';
    this.tells();
  }
  tells(): void {
    for (const listener of [...this.heard]) listener();
  }
  get listeners(): number {
    return this.heard.size;
  }
  get on(): string[] {
    return this.tracks.filter(({ mode }) => mode === 'showing').map(({ language }) => language);
  }
}

describe('the subtitles of the video of an article (ADR-0179 §5, §6)', () => {
  const SPANISH: OfferedCaptions = { language: 'es', id: 'c-es' };
  const ENGLISH: OfferedCaptions = { language: 'en', id: 'c-en' };
  let offered: readonly OfferedCaptions[];
  let reads: ArticleLanguage;
  let load: ReturnType<typeof vi.fn<(id: string) => Promise<ArticleCaptions>>>;
  let changed: ReturnType<typeof vi.fn<() => void>>;
  let element: FakeElement;
  let captions: VideoCaptions;
  /** What was asked for arrived. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    vi.stubGlobal('VTTCue', FakeCue);
    [offered, reads] = [[SPANISH, ENGLISH], 'es'];
    load = vi.fn<(id: string) => Promise<ArticleCaptions>>((id) => Promise.resolve({ cues: [{ start: 1500, end: 3000, text: `${id}: a <b> & c` }] }));
    changed = vi.fn<() => void>();
    element = new FakeElement();
    captions = new VideoCaptions({ offered: () => offered, load, reads: () => reads, sounds: () => 'es', changed });
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('offers one of each language to the menu of the browser, and asks for none until it is turned on', async () => {
    captions.attach(element);
    await settle();
    expect(element.tracks.map(({ label, language, mode }) => [label, language, mode])).toEqual([['Español', 'es', 'disabled'], ['English', 'en', 'disabled']]);
    expect([load.mock.calls.length, captions.language]).toEqual([0, undefined]);
  });

  it.each<[string, ArticleLanguage, readonly OfferedCaptions[], ArticleLanguage | undefined]>([
    ['off when the sound is in their language', 'es', [SPANISH, ENGLISH], undefined],
    ['on, in their language, when the sound is in another', 'en', [SPANISH, ENGLISH], 'en'],
    ['off when there are none in their language', 'en', [SPANISH], undefined],
  ])('begins %s', async (_name, language, given, expected) => {
    [reads, offered] = [language, given];
    captions.suit();
    captions.attach(element);
    await settle();
    expect([captions.language, element.on, load.mock.calls]).toEqual([expected, expected === undefined ? [] : [expected], expected === undefined ? [] : [[`c-${expected}`]]]);
  });

  it('shows what is chosen, as only text, and asks for each once', async () => {
    captions.attach(element);
    captions.choose('en');
    expect([captions.language, element.on]).toEqual(['en', ['en']]);
    await settle();
    captions.choose('es');
    captions.choose('en');
    captions.choose(undefined);
    await settle();
    expect(element.on).toEqual([]);
    expect(load.mock.calls).toEqual([['c-en'], ['c-es']]);
    expect(element.tracks[1]?.cues).toEqual([new FakeCue(1.5, 3, 'c-en: a &lt;b&gt; &amp; c')]);
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it('follows the menu of the browser, and its own changes told late change nothing', async () => {
    captions.attach(element);
    element.turns('en');
    await settle();
    expect([captions.language, element.tracks[1]?.cues.length, changed.mock.calls.length]).toEqual(['en', 1, 1]);
    captions.choose('es');
    element.tells();
    element.tells();
    expect([captions.language, changed.mock.calls.length]).toEqual(['es', 2]);
    element.turns(undefined);
    expect([captions.language, changed.mock.calls.length]).toEqual([undefined, 3]);
  });

  it('follows the language the article is read in until the person chooses', () => {
    captions.attach(element);
    reads = 'en';
    captions.suit();
    expect([captions.language, element.on]).toEqual(['en', ['en']]);
    captions.choose(undefined);
    captions.suit();
    expect([captions.language, element.on]).toEqual([undefined, []]);
  });

  it('is off again, and says why, when they do not arrive, and asks again when they are turned on again', async () => {
    const reason = new Error('offline');
    load.mockRejectedValueOnce(reason);
    captions.attach(element);
    captions.choose('en');
    await settle();
    expect([captions.language, captions.failure, element.on, changed.mock.calls.length]).toEqual([undefined, reason, [], 2]);
    captions.choose('en');
    expect(captions.failure).toBeUndefined();
    await settle();
    expect([captions.language, element.tracks[1]?.cues.length, load.mock.calls.length]).toEqual(['en', 1, 2]);
  });

  it('says nothing of ones that did not arrive when others were chosen meanwhile', async () => {
    load.mockRejectedValueOnce(new Error('offline'));
    captions.attach(element);
    captions.choose('en');
    captions.choose('es');
    await settle();
    expect([captions.language, captions.failure]).toEqual(['es', undefined]);
  });

  it('stays as it was in another `<video>`, without asking again', async () => {
    captions.attach(element);
    captions.choose('en');
    await settle();
    captions.attach(undefined);
    expect(element.listeners).toBe(0);
    const again = new FakeElement();
    captions.attach(again);
    await settle();
    expect([again.on, again.tracks[1]?.cues.length, load.mock.calls.length]).toEqual([['en'], 1, 1]);
  });

  it('says a line that is corrected as it is from then on, as only text', async () => {
    captions.attach(element);
    captions.correct('es', 0, 'before it arrived');
    captions.choose('es');
    await settle();
    captions.correct('es', 0, 'x < y');
    captions.correct('es', 7, 'there is no such line');
    captions.correct('en', 0, 'nor these arrived');
    expect(element.tracks.map(({ cues }) => cues)).toEqual([[new FakeCue(1.5, 3, 'x &lt; y')], []]);
  });

  it('does nothing where there are none', async () => {
    offered = [];
    captions.attach(element);
    await settle();
    expect([element.tracks, element.listeners, load.mock.calls]).toEqual([[], 0, []]);
  });
});
