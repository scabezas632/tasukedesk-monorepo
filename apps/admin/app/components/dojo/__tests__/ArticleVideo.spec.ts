// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ArticleVideo as VideoOfArticle } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

const api = vi.fn<(url: string) => Promise<VideoOfArticle>>();
function make(props: { duration?: number; untitled?: boolean } = {}) {
  api.mockReset().mockResolvedValue(video());
  vi.stubGlobal('useApi', () => api);
  const wrapper = mount(ArticleVideo, { props: { productId: 'p1', videoId: VIDEO, title: 'Cómo entrar', ...props }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}
type W = ReturnType<typeof make>;
const button = (wrapper: W) => wrapper.find<HTMLButtonElement>('[data-part="article-video-play"]');
const player = (wrapper: W) => wrapper.find<HTMLVideoElement>('[data-part="article-video-player"]');
const press = async (wrapper: W): Promise<void> => {
  button(wrapper).element.focus();
  await button(wrapper).trigger('click');
  await flushPromises();
};

describe('a video of an article in the panel (ADR-0170 §1)', () => {
  it('says what it is about and how long it is, and asks for nothing until it is pressed', () => {
    const wrapper = make({ duration: 90 });
    expect(wrapper.text().replace(/\s+/g, ' ')).toBe('Cómo entrar Reproducir video · 1:30');
    expect(player(wrapper).exists()).toBe(false);
    expect(api).not.toHaveBeenCalled();
    expect(button(make()).text()).toBe('Reproducir video'); // its length comes with the article: one just put in the text has none yet
  });

  it('plays in place once pressed, takes the focus of its button, and offers its qualities', async () => {
    const wrapper = make();
    await press(wrapper);
    expect(api).toHaveBeenCalledExactlyOnceWith(`/api/knowledge/products/p1/videos/${VIDEO}`);
    const shown = player(wrapper).element;
    expect(button(wrapper).exists()).toBe(false);
    expect([shown.src, shown.paused, shown.getAttribute('aria-label'), shown.hasAttribute('controls')]).toEqual(['https://store.example.test/720p', false, 'Cómo entrar', true]);
    expect([shown.getAttribute('width'), shown.getAttribute('height')]).toEqual(['1280', '720']);
    expect(document.activeElement).toBe(shown);
    expect(wrapper.text()).toContain('Cómo entrar');
    const quality = wrapper.get<HTMLSelectElement>('[data-part="article-video-quality"] select');
    expect(quality.findAll('option').map((option) => option.text())).toEqual(['Automática (720p)', '900p', '720p', '480p']);
    await quality.setValue('480p');
    expect(player(wrapper).element).toBe(shown);
    expect(shown.src).toBe('https://store.example.test/480p');
    expect(quality.findAll('option')[0]?.text()).toBe('Automática');
  });

  it('offers no quality when there is only one, and no title where the page has it', async () => {
    const wrapper = make({ untitled: true });
    api.mockResolvedValue(video([version('480p', 640, 360)]));
    expect(wrapper.text()).toBe('Reproducir video');
    await press(wrapper);
    expect(player(wrapper).attributes('aria-label')).toBe('Cómo entrar');
    expect(wrapper.find('[data-part="article-video-quality"]').exists()).toBe(false);
    expect(wrapper.text()).toBe('');
  });

  it('says that it is loading, and why it did not load, with a button to try again', async () => {
    const wrapper = make();
    const { promise, reject } = Promise.withResolvers<VideoOfArticle>();
    api.mockReturnValueOnce(promise);
    await press(wrapper);
    expect([button(wrapper).text(), button(wrapper).attributes('aria-busy')]).toEqual(['Cargando video…', 'true']);
    reject(Object.assign(new Error('gone'), { data: { data: { code: 'ARTICLE_VIDEO_NOT_FOUND' } } }));
    await flushPromises();
    const problem = () => wrapper.get('[data-part="article-video-error"]');
    expect([problem().text(), problem().attributes('role'), button(wrapper).text()]).toEqual(['Ese video ya no está: vuelve a subirlo.', 'alert', 'Reintentar']);
    api.mockRejectedValueOnce(new Error('offline'));
    await press(wrapper);
    expect(problem().text()).toBe('No pudimos cargar el video.');
    await press(wrapper);
    expect(player(wrapper).exists()).toBe(true);
  });

  it('stops when the page is left', async () => {
    const wrapper = make();
    await press(wrapper);
    const shown = player(wrapper).element;
    wrapper.unmount();
    expect([shown.paused, shown.getAttribute('src')]).toEqual([true, null]);
  });
});
