// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ArticleCaptions, ShownArticleVideo, ArticleVideo as VideoOfArticle } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VideoLanguages } from '../../../utils/video-languages';
import ArticleVideo from '../ArticleVideo.vue';

const VIDEO = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
const version = (quality: '1080p' | '720p' | '480p', width: number, height: number) => ({
  quality,
  width,
  height,
  size: 1_000_000,
  address: { method: 'GET' as const, url: `https://store.example.test/${quality}`, headers: {}, expiresAt: '2027-01-01T00:00:00.000Z' },
});
const video = (versions = [version('1080p', 1600, 900), version('720p', 1280, 720), version('480p', 854, 480)]): VideoOfArticle => ({ id: VIDEO, duration: 90, versions });

let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const api = vi.fn<(url: string) => Promise<VideoOfArticle | ArticleCaptions>>();
function make(shown: Partial<ShownArticleVideo> = {}, rest: { languages?: VideoLanguages } = {}) {
  api.mockReset().mockResolvedValue(video());
  vi.stubGlobal('useApi', () => api);
  const wrapper = mount(ArticleVideo, { props: { productId: 'p1', video: { id: VIDEO, duration: 90, coverId: 'i1', ...shown }, title: 'Cómo entrar', ...rest }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}
type W = ReturnType<typeof make>;
const button = (wrapper: W) => wrapper.find<HTMLButtonElement>('[data-part="article-video-play"]');
const player = (wrapper: W) => wrapper.find<HTMLVideoElement>('[data-part="article-video-player"]');
/** What is read of its button, and what is seen of it. */
const said = (wrapper: W): string[] => [button(wrapper).attributes('aria-label')!, button(wrapper).text()];
const press = async (wrapper: W): Promise<void> => {
  button(wrapper).element.focus();
  await button(wrapper).trigger('click');
  await flushPromises();
};

describe('the video of an article in the panel (ADR-0179 §2)', () => {
  it('shows its cover and how long it is, and asks for nothing of the video until it is pressed', () => {
    const wrapper = make();
    expect(said(wrapper)).toEqual(['Reproducir video 1:30', '1:30']);
    const cover = wrapper.get('img');
    expect([cover.attributes('src'), cover.attributes('alt')]).toEqual(['/api/knowledge/products/p1/images/i1', '']);
    expect(player(wrapper).exists()).toBe(false);
    expect(api).not.toHaveBeenCalled();
  });

  it('shows its button over a plain ground without a cover, or when it is gone', async () => {
    expect(make({ coverId: null }).find('img').exists()).toBe(false);
    const wrapper = make();
    await wrapper.get('img').trigger('error');
    expect([wrapper.find('img').exists(), said(wrapper)]).toEqual([false, ['Reproducir video 1:30', '1:30']]);
  });

  it('plays in place once pressed, takes the focus of its button, and offers its qualities', async () => {
    const wrapper = make();
    await press(wrapper);
    expect(api).toHaveBeenCalledExactlyOnceWith(`/api/knowledge/products/p1/videos/${VIDEO}`);
    const shown = player(wrapper).element;
    expect(button(wrapper).exists()).toBe(false);
    expect([shown.src, shown.paused, shown.getAttribute('aria-label'), shown.hasAttribute('controls')]).toEqual(['https://store.example.test/720p', false, 'Cómo entrar', true]);
    expect(shown.getAttribute('poster')).toBe('/api/knowledge/products/p1/images/i1');
    expect(document.activeElement).toBe(shown);
    const quality = wrapper.get<HTMLSelectElement>('[data-part="article-video-quality"] select');
    expect(quality.findAll('option').map((option) => option.text())).toEqual(['Automática (720p)', '900p', '720p', '480p']);
    await quality.setValue('480p');
    expect(player(wrapper).element).toBe(shown);
    expect(shown.src).toBe('https://store.example.test/480p');
    expect(quality.findAll('option')[0]?.text()).toBe('Automática');
  });

  it('offers no quality when there is only one', async () => {
    const wrapper = make();
    api.mockResolvedValue(video([version('480p', 640, 360)]));
    await press(wrapper);
    expect(player(wrapper).exists()).toBe(true);
    expect(wrapper.find('[data-part="article-video-quality"]').exists()).toBe(false);
  });

  it('says that it is loading, and why it did not load, with its button to try again', async () => {
    const wrapper = make();
    const { promise, reject } = Promise.withResolvers<VideoOfArticle>();
    api.mockReturnValueOnce(promise);
    await press(wrapper);
    expect([said(wrapper), button(wrapper).attributes('aria-busy')]).toEqual([['Cargando video…', 'Cargando video…'], 'true']);
    reject(Object.assign(new Error('gone'), { data: { data: { code: 'ARTICLE_VIDEO_NOT_FOUND' } } }));
    await flushPromises();
    const problem = () => wrapper.get('[data-part="article-video-error"]');
    expect([problem().text(), problem().attributes('role'), said(wrapper)]).toEqual(['Ese video ya no está: vuelve a subirlo.', 'alert', ['Reintentar', 'Reintentar']]);
    api.mockRejectedValueOnce(new Error('offline'));
    await press(wrapper);
    expect(problem().text()).toBe('No pudimos cargar el video.');
    await press(wrapper);
    expect(player(wrapper).exists()).toBe(true);
  });

  describe('with subtitles (ADR-0179 §6)', () => {
    const subtitles = (reads: 'es' | 'en', ...ids: string[]): VideoLanguages => ({ original: 'es', audios: [], captions: ids.map((id) => ({ language: id.endsWith('en') ? 'en' : 'es', id })), reads });
    const select = (wrapper: W) => wrapper.find<HTMLSelectElement>('[data-part="article-video-subtitles"] select');
    /** Each track of the video that is drawn: its language, whether it is on, and what it says. */
    const tracks = (wrapper: W) => [...player(wrapper).element.textTracks].map(({ language, mode, cues }) => [language, mode, [...(cues ?? [])].map((cue) => (cue as VTTCue).text)]);
    const saying = (text: string) => api.mockImplementation((url) => Promise.resolve(url.includes('/captions/') ? { cues: [{ start: 0, end: 1000, text }] } : video()));

    it('offers them by the name of their language, and asks for the ones that are turned on', async () => {
      const wrapper = make({}, { languages: subtitles('es', 'c-es', 'c-en') });
      saying('Hello');
      await press(wrapper);
      expect(select(wrapper).findAll('option').map((option) => option.text())).toEqual(['Desactivados', 'Español', 'Inglés']);
      expect([select(wrapper).element.value, tracks(wrapper).map(([, mode]) => mode)]).toEqual(['', ['disabled', 'disabled']]);
      await select(wrapper).setValue('en');
      await flushPromises();
      expect(api).toHaveBeenLastCalledWith(`/api/knowledge/products/p1/videos/${VIDEO}/captions/c-en`);
      expect(tracks(wrapper)).toEqual([['es', 'disabled', []], ['en', 'showing', ['Hello']]]);
    });

    it('begins with them on for who reads another language, and follows the language on screen', async () => {
      const wrapper = make({}, { languages: subtitles('en', 'c-es', 'c-en') });
      saying('Hello');
      await press(wrapper);
      expect(select(wrapper).element.value).toBe('en');
      await wrapper.setProps({ languages: subtitles('es', 'c-es', 'c-en') });
      expect(select(wrapper).element.value).toBe('');
    });

    it('draws another video, which goes on, when the ones it has are others', async () => {
      const wrapper = make({}, { languages: subtitles('en', 'c-en') });
      saying('Hello');
      await press(wrapper);
      const before = player(wrapper).element;
      saying('Hi');
      await wrapper.setProps({ languages: subtitles('en', 'c2-en') });
      await flushPromises();
      expect(player(wrapper).element).not.toBe(before);
      expect([player(wrapper).element.src, tracks(wrapper)]).toEqual(['https://store.example.test/720p', [['en', 'showing', ['Hi']]]]);
    });

    it('says that they did not arrive', async () => {
      const wrapper = make({}, { languages: subtitles('es', 'c-es') });
      await press(wrapper);
      const { promise, reject } = Promise.withResolvers<ArticleCaptions>();
      api.mockReturnValue(promise);
      await select(wrapper).setValue('es');
      reject(new Error('offline'));
      await flushPromises();
      expect([wrapper.get('[data-part="article-video-subtitles-error"]').text(), select(wrapper).element.value]).toEqual(['No pudimos cargar los subtítulos.', '']);
    });
  });

  describe('with the sound of another language (ADR-0179 §6)', () => {
    const languages = (reads: 'es' | 'en', audio: string | null = 'a-en'): VideoLanguages => ({ original: 'es', audios: audio === null ? [] : [{ language: 'en', id: audio }], captions: [], reads });
    const select = (wrapper: W) => wrapper.find<HTMLSelectElement>('[data-part="article-video-audio"] select');
    const asked = (): string[] => api.mock.calls.map(([url]) => url.split('/').at(-1)!);

    it('is heard in the language on screen, and in the one that is chosen', async () => {
      const wrapper = make({}, { languages: languages('es') });
      await press(wrapper);
      expect([select(wrapper).findAll('option').map((option) => option.text()), select(wrapper).element.value, asked()]).toEqual([['Español', 'Inglés'], 'es', [VIDEO]]);
      const shown = player(wrapper).element;
      await select(wrapper).setValue('en');
      await flushPromises();
      expect([asked(), player(wrapper).element === shown, select(wrapper).element.value]).toEqual([[VIDEO, 'a-en'], true, 'en']);
    });

    it('follows the language on screen, and goes back to its own sound when the other one is taken out', async () => {
      const wrapper = make({}, { languages: languages('en') });
      await press(wrapper);
      expect(asked()).toEqual(['a-en']);
      await wrapper.setProps({ languages: languages('es') });
      await flushPromises();
      expect(asked()).toEqual(['a-en', VIDEO]);
      await wrapper.setProps({ languages: languages('en', 'a2-en') });
      await flushPromises();
      expect(asked()).toEqual(['a-en', VIDEO, 'a2-en']);
      await wrapper.setProps({ languages: languages('en', null) });
      await flushPromises();
      expect([asked().at(-1), select(wrapper).exists()]).toEqual([VIDEO, false]);
    });

    it('goes on with the one it had when the other does not arrive, and says so', async () => {
      const wrapper = make({}, { languages: languages('es') });
      await press(wrapper);
      api.mockRejectedValueOnce(new Error('offline'));
      await select(wrapper).setValue('en');
      await flushPromises();
      expect([wrapper.get('[data-part="article-video-audio-error"]').text(), select(wrapper).element.value, player(wrapper).exists()]).toEqual(['No pudimos cambiar el audio.', 'es', true]);
    });
  });

  it('stops when the page is left', async () => {
    const wrapper = make();
    await press(wrapper);
    const shown = player(wrapper).element;
    wrapper.unmount();
    expect([shown.paused, shown.getAttribute('src')]).toEqual([true, null]);
  });
});
