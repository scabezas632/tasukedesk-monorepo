// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ArticleCaptionsHead, CaptionCue, CaptionGeneration } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ArticleActions } from '../../../utils/articles';
import * as files from '../../../utils/attachments';
import CaptionsRow from '../CaptionsRow.vue';

const copy = es.dojo.article.captions;
const VIDEO = { id: 'v1', duration: 90, coverId: null };
const HEAD: ArticleCaptionsHead = { id: 'c1', videoId: 'v1', lines: 2 };
const WRITING: CaptionGeneration = { status: 'WRITING', language: 'es', captions: null, reason: null };
const READY: CaptionGeneration = { status: 'READY', language: 'es', captions: { id: 'c9', videoId: 'v1', lines: 2 }, reason: null };
const LINES: CaptionCue[] = [{ start: 1000, end: 4000, text: 'Abre la obra.' }, { start: 72_500, end: 76_000, text: 'Elige Subir.' }];

let calls: { [K in 'addCaptions' | 'readCaptions' | 'captionGeneration' | 'generateCaptions' | 'discardCaptionGeneration']: ReturnType<typeof vi.fn<ArticleActions[K]>> };
beforeEach(() => {
  calls = {
    addCaptions: vi.fn<ArticleActions['addCaptions']>((_product, videoId, cues) => Promise.resolve({ ok: true, id: 'c2', videoId, lines: cues.length })),
    readCaptions: vi.fn<ArticleActions['readCaptions']>(() => Promise.resolve(LINES)),
    captionGeneration: vi.fn<ArticleActions['captionGeneration']>(() => Promise.resolve(null)),
    generateCaptions: vi.fn<ArticleActions['generateCaptions']>((_product, _video, language) => Promise.resolve({ ok: true, ...WRITING, language })),
    discardCaptionGeneration: vi.fn<ArticleActions['discardCaptionGeneration']>(() => Promise.resolve({ ok: true })),
  };
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.useRealTimers();
  watched.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const watched = vi.fn<(url: string) => undefined>();
const version = { quality: '720p', width: 1280, height: 720, size: 1, address: { method: 'GET', url: 'https://store.example.test/720p', headers: {}, expiresAt: '2027-01-01T00:00:00.000Z' } };
function make(captions: ArticleCaptionsHead | null = null, error?: string, heard?: string) {
  vi.stubGlobal('useApi', () => (url: string) => watched(url) ?? Promise.resolve({ id: 'v1', duration: 90, versions: [version] }));
  const wrapper = mount(CaptionsRow, { props: { productId: 'p1', video: VIDEO, title: 'Subir un archivo', language: 'es', captions, actions: calls, error, heard, generator: heard !== undefined }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}
type W = ReturnType<typeof make>;
const words = (wrapper: W): string => wrapper.get('[data-part="captions-row"]').text().replace(/\s+/g, ' ');
const press = async (wrapper: W, part: string): Promise<void> => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const upload = async (wrapper: W, text: string): Promise<void> => {
  const input = wrapper.get<HTMLInputElement>('[data-part="captions-input"]');
  Object.defineProperty(input.element, 'files', { value: [new File([text], 'demo.srt')], configurable: true });
  await input.trigger('change');
  await vi.waitFor(() => expect(wrapper.get('[data-part="captions-choose"]').attributes('aria-busy')).toBeUndefined());
};

describe('the subtitles of a video in one language (ADR-0179 §5)', () => {
  it('takes a file and gives the draft what it says', async () => {
    const wrapper = make();
    expect(words(wrapper)).toContain('Subtítulos en español');
    expect(words(wrapper)).toContain(copy.hint);
    await upload(wrapper, '1\n00:00:01,000 --> 00:00:04,000\nAbre la obra.\n');
    expect(calls.addCaptions).toHaveBeenCalledExactlyOnceWith('p1', 'v1', [LINES[0]]);
    expect(wrapper.emitted('change')).toEqual([[{ id: 'c2', videoId: 'v1', lines: 1 }]]);
  });

  it('says why a file is not taken: it is not one, or the API refuses it', async () => {
    const wrapper = make();
    await upload(wrapper, 'once upon a time');
    expect(wrapper.get('[data-part="captions-failure"]').text()).toBe(copy.reasons.UNREADABLE);
    expect(calls.addCaptions).not.toHaveBeenCalled();
    calls.addCaptions.mockResolvedValueOnce({ ok: false, code: 'INVALID_ARTICLE_CAPTIONS', reason: 'AFTER_THE_VIDEO' });
    await upload(wrapper, '09:00.000 --> 09:01.000\nTarde');
    expect(wrapper.get('[data-part="captions-failure"]').text()).toBe(copy.reasons.AFTER_THE_VIDEO);
    calls.addCaptions.mockResolvedValueOnce({ ok: false, code: 'ARTICLE_VIDEO_NOT_FOUND' });
    await upload(wrapper, '00:00.000 --> 00:01.000\nHola');
    expect(wrapper.get('[data-part="captions-failure"]').text()).toBe(es.errors.ARTICLE_VIDEO_NOT_FOUND);
    expect(wrapper.emitted('change')).toBeUndefined();
  });

  it('says how many lines there are, takes them out and puts them back', async () => {
    const wrapper = make(HEAD);
    expect(words(wrapper)).toContain('2 líneas');
    await press(wrapper, 'captions-remove');
    await wrapper.setProps({ captions: null });
    expect(words(wrapper)).toContain(copy.removed);
    await press(wrapper, 'captions-restore');
    expect(wrapper.emitted('change')).toEqual([[null], [HEAD]]);
  });

  it('says that the ones of another video are not seen, and takes others', () => {
    const wrapper = make({ ...HEAD, videoId: 'v0' });
    expect(words(wrapper)).toContain(copy.otherVideo);
    expect([wrapper.find('[data-part="captions-choose"]').exists(), wrapper.find('[data-part="captions-review"]').exists()]).toEqual([true, false]);
  });

  it('says why the draft was not saved with them', () => {
    const wrapper = make(HEAD, 'Ya no están.');
    expect([wrapper.get('[role="alert"]').text(), wrapper.get('[data-part="captions-row"]').attributes('data-invalid')]).toEqual(['Ya no están.', 'true']);
  });
});

describe('reviewing the subtitles beside the video (ADR-0179 §5)', () => {
  const open = async () => {
    const wrapper = make(HEAD);
    await press(wrapper, 'captions-review');
    return wrapper;
  };
  const lines = (wrapper: W) => wrapper.findAll('[data-part="captions-line"]');
  const field = (wrapper: W, at: number) => lines(wrapper)[at]!.get('textarea');
  const film = (wrapper: W) => wrapper.get<HTMLVideoElement>('[data-part="article-video-player"]').element;
  const dialog = (wrapper: W) => wrapper.find('[data-part="captions-dialog"]');

  it('shows each line with its second, which takes the video there', async () => {
    const wrapper = await open();
    expect(calls.readCaptions).toHaveBeenCalledExactlyOnceWith('p1', 'v1', 'c1');
    expect(lines(wrapper).map((line) => [line.get('button').text(), line.get('button').attributes('aria-label'), line.get('textarea').element.value])).toEqual([['0:01', 'Ir a 0:01', 'Abre la obra.'], ['1:12', 'Ir a 1:12', 'Elige Subir.']]);
    await lines(wrapper)[1]!.get('button').trigger('click');
    await flushPromises();
    film(wrapper).dispatchEvent(new Event('loadedmetadata')); // there as soon as it opens, not at the start
    expect(film(wrapper).currentTime).toBe(72.5);
    film(wrapper).dispatchEvent(new Event('timeupdate'));
    await flushPromises();
    expect(lines(wrapper).map((line) => line.attributes('aria-current'))).toEqual([undefined, 'true']);
  });

  it('reads over the video what is corrected, before and after it plays', async () => {
    const wrapper = await open();
    const heard = (): string[] => wrapper.findAll('[data-part="article-video-lines"] span').map((line) => line.text());
    const at = async (seconds: number): Promise<void> => {
      film(wrapper).currentTime = seconds;
      film(wrapper).dispatchEvent(new Event('timeupdate'));
      await flushPromises();
    };
    await field(wrapper, 0).setValue('Abre la <obra>.');
    await press(wrapper, 'article-video-play');
    film(wrapper).dispatchEvent(new Event('loadedmetadata'));
    await at(1.5);
    expect(heard()).toEqual(['Abre la <obra>.']);
    await at(72.6);
    expect(heard()).toEqual(['Elige Subir.']);
    await field(wrapper, 1).setValue('Elige «Subir».');
    await flushPromises();
    expect(heard()).toEqual(['Elige «Subir».']);
    // Whoever corrects them has nothing to choose but how fast it goes.
    await press(wrapper, 'article-video-settings');
    expect(wrapper.findAll('[data-part="article-video-menu"] [role="menuitem"]').map((item) => item.text().replace(/\s+/g, ' '))).toEqual(['Velocidad Normal']);
    expect(wrapper.find('[data-part="article-video-subtitles-toggle"]').exists()).toBe(false);
  });

  it('keeps the corrected ones as others, which the draft names from then on', async () => {
    const wrapper = await open();
    await field(wrapper, 1).setValue('Elige «Subir».');
    await press(wrapper, 'captions-use');
    expect(calls.addCaptions).toHaveBeenCalledExactlyOnceWith('p1', 'v1', [LINES[0], { ...LINES[1], text: 'Elige «Subir».' }]);
    expect(wrapper.emitted('change')).toEqual([[{ id: 'c2', videoId: 'v1', lines: 2 }]]);
    expect(dialog(wrapper).exists()).toBe(false);
  });

  it('keeps nothing when nothing was corrected', async () => {
    const wrapper = await open();
    await press(wrapper, 'captions-use');
    expect([calls.addCaptions.mock.calls, wrapper.emitted('change'), dialog(wrapper).exists()]).toEqual([[], undefined, false]);
    expect(document.activeElement).toBe(wrapper.get('[data-part="captions-review"]').element);
  });

  it('stays open with what was typed when they are not taken, and says why', async () => {
    const wrapper = await open();
    for (const at of [0, 1]) await field(wrapper, at).setValue('');
    expect(lines(wrapper)[0]!.text()).toContain(copy.dialog.empty);
    calls.addCaptions.mockResolvedValueOnce({ ok: false, code: 'INVALID_ARTICLE_CAPTIONS', reason: 'REQUIRED' });
    await press(wrapper, 'captions-use');
    expect(wrapper.get('[data-part="captions-refused"]').text()).toBe(copy.reasons.REQUIRED);
    expect(field(wrapper, 0).element.value).toBe('');
  });

  it('asks before what was corrected is lost, and only then', async () => {
    const wrapper = await open();
    await press(wrapper, 'captions-cancel');
    expect(dialog(wrapper).exists()).toBe(false);
    await press(wrapper, 'captions-review');
    await field(wrapper, 0).setValue('Otra cosa');
    dialog(wrapper).element.dispatchEvent(new Event('cancel', { cancelable: true }));
    await flushPromises();
    expect(dialog(wrapper).text()).toContain(copy.dialog.unsaved);
    await press(wrapper, 'captions-stay');
    expect(field(wrapper, 0).element.value).toBe('Otra cosa');
    await press(wrapper, 'captions-cancel');
    await press(wrapper, 'captions-discard');
    expect([dialog(wrapper).exists(), wrapper.emitted('change')]).toEqual([false, undefined]);
  });

  it('downloads them as they are written, to translate them elsewhere', async () => {
    const save = vi.spyOn(files, 'saveBlob').mockImplementation(() => undefined);
    const wrapper = await open();
    await field(wrapper, 0).setValue(' ');
    await field(wrapper, 1).setValue('Elige «Subir».');
    await press(wrapper, 'captions-download');
    const [blob, name] = save.mock.calls[0]!;
    expect([await blob.text(), blob.type, name]).toEqual(['WEBVTT\n\n00:01:12.500 --> 00:01:16.000\nElige «Subir».\n', 'text/vtt', 'subtitulos-es.vtt']);
  });

  it('says why they cannot be read', async () => {
    calls.readCaptions.mockRejectedValueOnce(Object.assign(new Error('gone'), { data: { data: { code: 'ARTICLE_CAPTIONS_NOT_FOUND' } } }));
    const wrapper = await open();
    expect([dialog(wrapper).exists(), wrapper.get('[data-part="captions-failure"]').text()]).toEqual([false, es.errors.ARTICLE_CAPTIONS_NOT_FOUND]);
  });
});

describe('the subtitles that a service writes (ADR-0179 §7)', () => {
  const parts = (wrapper: W): string[] => wrapper.findAll('[data-part="captions-row"] button').map((button) => button.attributes('data-part') ?? '');
  const generating = async (state: CaptionGeneration | null, heard = 'v1', captions: ArticleCaptionsHead | null = null) => {
    calls.captionGeneration.mockResolvedValue(state);
    const wrapper = make(captions, undefined, heard);
    await flushPromises();
    return wrapper;
  };

  it('are offered only where there is something to listen to and who does', async () => {
    const without = make();
    await flushPromises();
    expect([parts(without), calls.captionGeneration.mock.calls]).toEqual([['captions-choose'], []]);
    const wrapper = await generating(null);
    expect([words(wrapper).includes(copy.hintOrGenerate), parts(wrapper)]).toEqual([true, ['captions-choose', 'captions-generate']]);
  });

  it('are asked for in the language of the row, and go on without the page', async () => {
    const wrapper = await generating(null, 'a1');
    await press(wrapper, 'captions-generate');
    expect(calls.generateCaptions).toHaveBeenCalledExactlyOnceWith('p1', 'a1', 'es');
    expect([wrapper.get('[role="status"]').text(), parts(wrapper)]).toEqual([copy.writing, ['captions-cancel-writing']]);
    await press(wrapper, 'captions-cancel-writing');
    expect(calls.discardCaptionGeneration).toHaveBeenCalledExactlyOnceWith('p1', 'a1');
    expect(parts(wrapper)).toEqual(['captions-choose', 'captions-generate']);
  });

  it('leave the focus in the row, which a busy button loses', async () => {
    const wrapper = await generating(null);
    const button = wrapper.get<HTMLElement>('[data-part="captions-generate"]').element;
    button.focus();
    calls.generateCaptions.mockImplementationOnce(() => {
      button.blur();
      return Promise.resolve({ ok: true, ...WRITING });
    });
    await press(wrapper, 'captions-generate');
    expect(document.activeElement).toBe(wrapper.get('[data-part="captions-row"]').element);
  });

  it('says why they are not asked for', async () => {
    const wrapper = await generating(null);
    calls.generateCaptions.mockResolvedValueOnce({ ok: false, code: 'CAPTION_GENERATOR_NOT_CONFIGURED' });
    await press(wrapper, 'captions-generate');
    expect(wrapper.get('[data-part="captions-failure"]').text()).toBe(es.errors.CAPTION_GENERATOR_NOT_CONFIGURED);
  });

  it('are looked at every ten seconds until they end, whatever fails meanwhile', async () => {
    vi.useFakeTimers();
    const wrapper = await generating(WRITING);
    calls.captionGeneration.mockRejectedValueOnce(new Error('offline'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(words(wrapper)).toContain(copy.writing);
    calls.captionGeneration.mockResolvedValue(READY);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([wrapper.get('[role="status"]').text(), parts(wrapper)]).toEqual([copy.ready, ['captions-review', 'captions-discard-written']]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.captionGeneration).toHaveBeenCalledTimes(3);
  });

  it('stops looking once the row goes', async () => {
    vi.useFakeTimers();
    const wrapper = await generating(WRITING);
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.captionGeneration).toHaveBeenCalledOnce();
  });

  it('are used as they are once somebody reviewed them, without others being kept', async () => {
    const wrapper = await generating(READY);
    await press(wrapper, 'captions-review');
    expect(calls.readCaptions).toHaveBeenCalledExactlyOnceWith('p1', 'v1', 'c9');
    expect(wrapper.get('[data-part="captions-automatic"]').text()).toBe(copy.dialog.automatic);
    await press(wrapper, 'captions-cancel');
    expect([wrapper.emitted('change'), parts(wrapper)]).toEqual([undefined, ['captions-review', 'captions-discard-written']]);
    await press(wrapper, 'captions-review');
    await press(wrapper, 'captions-use');
    expect([wrapper.emitted('change'), calls.addCaptions.mock.calls, calls.discardCaptionGeneration.mock.calls]).toEqual([[[READY.captions]], [], [['p1', 'v1']]]);
    expect(wrapper.find('[data-part="captions-dialog"]').exists()).toBe(false);
  });

  it('are others once a line is corrected', async () => {
    const wrapper = await generating(READY);
    await press(wrapper, 'captions-review');
    await wrapper.get('[data-part="captions-line"] textarea').setValue('Abre la obra «Norte».');
    await press(wrapper, 'captions-use');
    expect(calls.addCaptions).toHaveBeenCalledExactlyOnceWith('p1', 'v1', [{ ...LINES[0], text: 'Abre la obra «Norte».' }, LINES[1]]);
    expect([wrapper.emitted('change'), calls.discardCaptionGeneration.mock.calls]).toEqual([[[{ id: 'c2', videoId: 'v1', lines: 2 }]], [['p1', 'v1']]]);
  });

  it('are reviewed over the sound where they are heard', async () => {
    const wrapper = await generating(READY, 'a1');
    await press(wrapper, 'captions-review');
    expect(calls.readCaptions).toHaveBeenCalledExactlyOnceWith('p1', 'v1', 'c9');
    await press(wrapper, 'article-video-play');
    expect(watched).toHaveBeenCalledExactlyOnceWith('/api/knowledge/products/p1/videos/a1');
  });

  it('are discarded without being read', async () => {
    const wrapper = await generating(READY);
    calls.discardCaptionGeneration.mockResolvedValueOnce({ ok: false, code: 'ARTICLE_NOT_ALLOWED' });
    await press(wrapper, 'captions-discard-written');
    expect([wrapper.get('[data-part="captions-failure"]').text(), parts(wrapper)]).toEqual([es.errors.ARTICLE_NOT_ALLOWED, ['captions-review', 'captions-discard-written']]);
    await press(wrapper, 'captions-discard-written');
    expect([wrapper.emitted('change'), parts(wrapper)]).toEqual([undefined, ['captions-choose', 'captions-generate']]);
  });

  it.each(['NO_SPEECH', 'FAILED'] as const)('says why there are none, and a file is as good: %s', async (reason) => {
    const wrapper = await generating({ status: 'FAILED', language: 'es', captions: null, reason });
    expect([wrapper.get('[data-part="captions-failure"]').text(), parts(wrapper)]).toEqual([copy.failures[reason], ['captions-choose', 'captions-generate']]);
    await upload(wrapper, '00:00.000 --> 00:01.000\nHola');
    expect(calls.discardCaptionGeneration).toHaveBeenCalledExactlyOnceWith('p1', 'v1');
  });

  it('give way to the ones the draft has, and to none in another language', async () => {
    expect(parts(await generating(READY, 'v1', HEAD))).toEqual(['captions-review', 'captions-remove']);
    expect(parts(await generating({ ...READY, language: 'en' }))).toEqual(['captions-choose', 'captions-generate']);
  });

  it('are those of the sound there is now', async () => {
    const wrapper = await generating(WRITING, 'a1');
    calls.captionGeneration.mockResolvedValue(null);
    await wrapper.setProps({ heard: 'a2' });
    await flushPromises();
    expect([calls.captionGeneration.mock.calls, parts(wrapper)]).toEqual([[['p1', 'a1'], ['p1', 'a2']], ['captions-choose', 'captions-generate']]);
    await wrapper.setProps({ heard: undefined });
    expect(parts(wrapper)).toEqual(['captions-choose']);
  });
});
