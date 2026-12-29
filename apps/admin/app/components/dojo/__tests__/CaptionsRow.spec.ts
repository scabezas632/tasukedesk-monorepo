// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ArticleCaptionsHead, CaptionCue } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ArticleActions } from '../../../utils/articles';
import * as files from '../../../utils/attachments';
import CaptionsRow from '../CaptionsRow.vue';

const copy = es.dojo.article.captions;
const VIDEO = { id: 'v1', duration: 90, coverId: null };
const HEAD: ArticleCaptionsHead = { id: 'c1', videoId: 'v1', lines: 2 };
const LINES: CaptionCue[] = [{ start: 1000, end: 4000, text: 'Abre la obra.' }, { start: 72_500, end: 76_000, text: 'Elige Subir.' }];

let calls: { [K in 'addCaptions' | 'readCaptions']: ReturnType<typeof vi.fn<ArticleActions[K]>> };
beforeEach(() => {
  calls = {
    addCaptions: vi.fn<ArticleActions['addCaptions']>((_product, videoId, cues) => Promise.resolve({ ok: true, id: 'c2', videoId, lines: cues.length })),
    readCaptions: vi.fn<ArticleActions['readCaptions']>(() => Promise.resolve(LINES)),
  };
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const version = { quality: '720p', width: 1280, height: 720, size: 1, address: { method: 'GET', url: 'https://store.example.test/720p', headers: {}, expiresAt: '2027-01-01T00:00:00.000Z' } };
function make(captions: ArticleCaptionsHead | null = null, error?: string) {
  vi.stubGlobal('useApi', () => () => Promise.resolve({ id: 'v1', duration: 90, versions: [version] }));
  const wrapper = mount(CaptionsRow, { props: { productId: 'p1', video: VIDEO, title: 'Subir un archivo', language: 'es', captions, actions: calls, error }, attachTo: document.body });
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
    expect(film(wrapper).currentTime).toBe(72.5);
    film(wrapper).dispatchEvent(new Event('timeupdate'));
    await flushPromises();
    expect(lines(wrapper).map((line) => line.attributes('aria-current'))).toEqual([undefined, 'true']);
  });

  it('reads over the video what is corrected, before and after it plays', async () => {
    const wrapper = await open();
    const heard = (): string[] => [...(film(wrapper).textTracks[0]?.cues ?? [])].map((cue) => (cue as VTTCue).text);
    await field(wrapper, 0).setValue('Abre la <obra>.');
    await press(wrapper, 'article-video-play');
    expect(film(wrapper).textTracks[0]?.mode).toBe('showing');
    expect(heard()).toEqual(['Abre la &lt;obra&gt;.', 'Elige Subir.']);
    await field(wrapper, 1).setValue('Elige «Subir».');
    expect(heard()[1]).toBe('Elige «Subir».');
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
