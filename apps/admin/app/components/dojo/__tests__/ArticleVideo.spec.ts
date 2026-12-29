// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper } from '@vue/test-utils';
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

const part = (wrapper: W, name: string) => wrapper.find<HTMLElement>(`[data-part="article-video-${name}"]`);
type Choice = 'quality' | 'subtitles' | 'audio' | 'speed';
const items = (wrapper: W) => wrapper.findAll<HTMLElement>('[data-part="article-video-menu"] [role^="menuitem"]');
const click = async (wrapper: W, name: string): Promise<void> => {
  part(wrapper, name).element.focus();
  await part(wrapper, name).trigger('click');
  await flushPromises();
};
/** What the gear offers, each with what is chosen; the menu is left closed. */
const offers = async (wrapper: W): Promise<string[]> => {
  await click(wrapper, 'settings');
  const said = items(wrapper).map((item) => item.text().replace(/\s+/g, ' '));
  await click(wrapper, 'settings');
  return said;
};
/** What there is to choose of one of them, with the one that is chosen marked; the menu is left closed. */
const choices = async (wrapper: W, name: Choice): Promise<string[]> => {
  await click(wrapper, 'settings');
  await click(wrapper, name);
  const said = items(wrapper).slice(1).map((item) => `${item.attributes('aria-checked') === 'true' ? '• ' : ''}${item.text()}`);
  await click(wrapper, 'settings');
  return said;
};
const choose = async (wrapper: W, name: Choice, option: string): Promise<void> => {
  await click(wrapper, 'settings');
  await click(wrapper, name);
  await items(wrapper).find((item) => item.text() === option)!.trigger('click');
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
    expect([shown.src, shown.paused, shown.getAttribute('aria-label'), shown.hasAttribute('controls')]).toEqual(['https://store.example.test/720p', false, 'Cómo entrar', false]);
    expect(shown.getAttribute('poster')).toBe('/api/knowledge/products/p1/images/i1');
    expect(document.activeElement).toBe(shown);
    expect(await offers(wrapper)).toEqual(['Calidad Automática (720p)', 'Velocidad Normal']);
    expect(await choices(wrapper, 'quality')).toEqual(['• Automática (720p)', '900p', '720p', '480p']);
    await choose(wrapper, 'quality', '480p');
    expect([player(wrapper).element, shown.src, part(wrapper, 'menu').exists()]).toEqual([shown, 'https://store.example.test/480p', false]);
    expect(await choices(wrapper, 'quality')).toEqual(['Automática', '900p', '720p', '• 480p']);
  });

  it('has the same controls as the academy: where it is, its sound and its speed, also with the keyboard', async () => {
    const wrapper = make();
    await press(wrapper);
    const shown = player(wrapper).element;
    shown.dispatchEvent(new Event('loadedmetadata'));
    shown.currentTime = 65.4;
    shown.dispatchEvent(new Event('timeupdate'));
    await flushPromises();
    const time = part(wrapper, 'time') as DOMWrapper<HTMLInputElement>;
    expect([time.element.value, time.attributes('aria-label'), time.attributes('aria-valuetext'), part(wrapper, 'clock').text()]).toEqual(['65.4', 'Avance', '1:05 de 1:30', '1:05 / 1:30']);
    await time.setValue('30');
    expect(shown.currentTime).toBe(30);
    await player(wrapper).trigger('keydown', { key: 'ArrowRight' });
    expect(shown.currentTime).toBe(35);
    expect(part(wrapper, 'toggle').attributes('aria-label')).toBe('Pausar');
    await click(wrapper, 'toggle');
    expect([shown.paused, part(wrapper, 'toggle').attributes('aria-label')]).toEqual([true, 'Reproducir']);
    await click(wrapper, 'mute');
    expect([shown.muted, part(wrapper, 'mute').attributes('aria-label')]).toEqual([true, 'Activar el sonido']);
    await (part(wrapper, 'volume') as DOMWrapper<HTMLInputElement>).setValue('0.3');
    expect([shown.muted, shown.volume]).toEqual([false, 0.3]);
    expect(await choices(wrapper, 'speed')).toEqual(['0,5×', '0,75×', '• Normal', '1,25×', '1,5×', '2×']);
    await choose(wrapper, 'speed', '1,5×');
    expect(shown.playbackRate).toBe(1.5);
  });

  it('walks the menu of the gear with the arrows, and gives the focus back to the gear', async () => {
    const wrapper = make();
    await press(wrapper);
    const at = () => document.activeElement as HTMLElement;
    const key = async (name: string): Promise<boolean> => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
      at().dispatchEvent(event);
      await flushPromises();
      return event.defaultPrevented;
    };
    const said = () => at().textContent?.replace(/\s+/g, ' ').trim();
    await click(wrapper, 'settings');
    expect([part(wrapper, 'settings').attributes('aria-expanded'), part(wrapper, 'menu').attributes('aria-label'), said()]).toEqual(['true', 'Ajustes', 'Calidad Automática (720p)']);
    await key('ArrowUp');
    expect(said()).toBe('Velocidad Normal');
    await key('ArrowRight');
    expect([part(wrapper, 'menu').attributes('aria-label'), said()]).toEqual(['Velocidad', 'Normal']);
    await key('Home');
    expect(said()).toBe('Volver Velocidad');
    await key('Enter');
    at().click();
    await flushPromises();
    expect(said()).toBe('Velocidad Normal');
    expect([await key('Escape'), part(wrapper, 'menu').exists(), at() === part(wrapper, 'settings').element]).toEqual([true, false, true]);
  });

  it('offers no quality when there is only one', async () => {
    const wrapper = make();
    api.mockResolvedValue(video([version('480p', 640, 360)]));
    await press(wrapper);
    expect(player(wrapper).exists()).toBe(true);
    expect(await offers(wrapper)).toEqual(['Velocidad Normal']);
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
    const on = (wrapper: W): boolean => part(wrapper, 'subtitles-toggle').attributes('aria-pressed') === 'true';
    /** What is written over the picture. */
    const lines = (wrapper: W): string[] => part(wrapper, 'lines').exists() ? part(wrapper, 'lines').findAll('span').map((line) => line.text()) : [];
    const saying = (text: string) => api.mockImplementation((url) => Promise.resolve(url.includes('/captions/') ? { cues: [{ start: 0, end: 1000, text }] } : video()));

    it('offers them by the name of their language, and asks for the ones that are turned on', async () => {
      const wrapper = make({}, { languages: subtitles('es', 'c-es', 'c-en') });
      saying('Hello');
      await press(wrapper);
      expect(await choices(wrapper, 'subtitles')).toEqual(['• Desactivados', 'Español', 'Inglés']);
      expect([on(wrapper), lines(wrapper)]).toEqual([false, []]);
      await choose(wrapper, 'subtitles', 'Inglés');
      expect(api).toHaveBeenLastCalledWith(`/api/knowledge/products/p1/videos/${VIDEO}/captions/c-en`);
      expect([on(wrapper), lines(wrapper), part(wrapper, 'lines').attributes('lang')]).toEqual([true, ['Hello'], 'en']);
      expect([...player(wrapper).element.textTracks].filter(({ mode }) => mode === 'showing')).toEqual([]); // the browser draws none
      await click(wrapper, 'subtitles-toggle');
      expect([on(wrapper), lines(wrapper)]).toEqual([false, []]);
    });

    it('begins with them on for who reads another language, and follows the language on screen', async () => {
      const wrapper = make({}, { languages: subtitles('en', 'c-es', 'c-en') });
      saying('Hello');
      await press(wrapper);
      expect(await choices(wrapper, 'subtitles')).toEqual(['Desactivados', 'Español', '• Inglés']);
      await wrapper.setProps({ languages: subtitles('es', 'c-es', 'c-en') });
      expect(on(wrapper)).toBe(false);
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
      expect([player(wrapper).element.src, lines(wrapper)]).toEqual(['https://store.example.test/720p', ['Hi']]);
    });

    it('says that they did not arrive', async () => {
      const wrapper = make({}, { languages: subtitles('es', 'c-es') });
      await press(wrapper);
      const { promise, reject } = Promise.withResolvers<ArticleCaptions>();
      api.mockReturnValue(promise);
      await click(wrapper, 'subtitles-toggle');
      reject(new Error('offline'));
      await flushPromises();
      expect([wrapper.get('[data-part="article-video-subtitles-error"]').text(), on(wrapper)]).toEqual(['No pudimos cargar los subtítulos.', false]);
    });
  });

  describe('with the sound of another language (ADR-0179 §6)', () => {
    const languages = (reads: 'es' | 'en', audio: string | null = 'a-en'): VideoLanguages => ({ original: 'es', audios: audio === null ? [] : [{ language: 'en', id: audio }], captions: [], reads });
    const asked = (): string[] => api.mock.calls.map(([url]) => url.split('/').at(-1)!);

    it('is heard in the language on screen, and in the one that is chosen', async () => {
      const wrapper = make({}, { languages: languages('es') });
      await press(wrapper);
      expect([await choices(wrapper, 'audio'), asked()]).toEqual([['• Español', 'Inglés'], [VIDEO]]);
      const shown = player(wrapper).element;
      await choose(wrapper, 'audio', 'Inglés');
      expect([asked(), player(wrapper).element === shown, await choices(wrapper, 'audio')]).toEqual([[VIDEO, 'a-en'], true, ['Español', '• Inglés']]);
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
      expect([asked().at(-1), await offers(wrapper)]).toEqual([VIDEO, ['Calidad Automática (720p)', 'Velocidad Normal']]);
    });

    it('goes on with the one it had when the other does not arrive, and says so', async () => {
      const wrapper = make({}, { languages: languages('es') });
      await press(wrapper);
      api.mockRejectedValueOnce(new Error('offline'));
      await choose(wrapper, 'audio', 'Inglés');
      expect([wrapper.get('[data-part="article-video-audio-error"]').text(), await choices(wrapper, 'audio'), player(wrapper).exists()]).toEqual(['No pudimos cambiar el audio.', ['• Español', 'Inglés'], true]);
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
