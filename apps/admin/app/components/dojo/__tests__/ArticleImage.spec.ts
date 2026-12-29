// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ArticleImage from '../ArticleImage.vue';

const webp = (flags: number): Blob => new Blob(['RIFF0000WEBPVP8X', new Uint8Array([10, 0, 0, 0, flags, 0, 0, 0])], { type: 'image/webp' });
const [SOURCE, STILL] = ['/api/knowledge/products/p1/images/i1', 'blob:first-frame'];

/** ADR-0179 §9: a GIF among the words of an article, in Dojo: the same button and the same rule as its customers have. */
describe('an image of an article', () => {
  const asked = vi.fn<typeof fetch>();
  const revoke = vi.fn();
  beforeEach(() => {
    asked.mockReset().mockImplementation(() => Promise.resolve(new Response(webp(0x02))));
    revoke.mockReset();
    vi.stubGlobal('fetch', asked);
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width: 640, height: 360, close: () => undefined }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['first frame'])));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue(STILL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoke);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const lessMotion = () => vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query === '(prefers-reduced-motion: reduce)' }) as never);
  const arrived = async () => {
    const wrapper = mount(ArticleImage, { props: { src: SOURCE, alt: 'El menú' }, attrs: { class: 'markdown__image', loading: 'lazy' }, attachTo: document.body });
    await wrapper.get('img').trigger('load');
    await flushPromises();
    return wrapper;
  };

  it('is an image and nothing else until it arrives, and when it does not move', async () => {
    asked.mockResolvedValue(new Response(webp(0x10)));
    const wrapper = mount(ArticleImage, { props: { src: SOURCE, alt: 'El menú' }, attrs: { class: 'markdown__image', loading: 'lazy' } });
    expect(asked).not.toHaveBeenCalled();
    await wrapper.get('img').trigger('load');
    await flushPromises();
    expect(asked.mock.calls.map(([address]) => address)).toEqual([SOURCE]);
    expect(wrapper.get('img').attributes()).toMatchObject({ src: SOURCE, alt: 'El menú', class: 'markdown__image', loading: 'lazy' });
    expect(wrapper.find('button').exists()).toBe(false);
  });

  const still = (wrapper: Awaited<ReturnType<typeof arrived>>) => wrapper.find('[data-part="article-image-still"]');
  const hidden = (wrapper: Awaited<ReturnType<typeof arrived>>) => (wrapper.get('img').attributes('style') ?? '').includes('visibility: hidden');

  it('is paused at its first frame, over its place, and played again with the same button', async () => {
    const wrapper = await arrived();
    const button = wrapper.get('button');
    expect([button.attributes('type'), button.text(), still(wrapper).exists(), hidden(wrapper)]).toEqual(['button', 'Pausar la imagen', false, false]);
    await button.trigger('click');
    expect(still(wrapper).attributes()).toMatchObject({ src: STILL, alt: 'El menú' });
    expect([hidden(wrapper), button.text()]).toEqual([true, 'Reproducir la imagen']);
    await button.trigger('click');
    expect([still(wrapper).exists(), hidden(wrapper), button.text()]).toEqual([false, false, 'Pausar la imagen']);
    wrapper.unmount();
    expect(revoke.mock.calls).toEqual([[STILL]]);
  });

  it('never moves for whoever asked for less motion until they play it: it is not seen before it is known', async () => {
    lessMotion();
    const wrapper = mount(ArticleImage, { props: { src: SOURCE, alt: 'El menú' } });
    expect(hidden(wrapper)).toBe(true);
    await wrapper.get('img').trigger('load');
    await flushPromises();
    expect([still(wrapper).attributes('src'), hidden(wrapper), wrapper.get('button').text()]).toEqual([STILL, true, 'Reproducir la imagen']);
    await wrapper.get('button').trigger('click');
    expect([still(wrapper).exists(), hidden(wrapper)]).toEqual([false, false]);
  });

  it('says that it cannot be shown to whoever asked for less motion where the browser cannot draw it still', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('Not supported')));
    expect((await arrived()).emitted('error')).toBeUndefined();
    lessMotion();
    expect((await arrived()).emitted('error')).toHaveLength(1);
  });

  it('is shown as it came when it cannot be read again', async () => {
    lessMotion();
    asked.mockRejectedValue(new TypeError('offline'));
    const wrapper = await arrived();
    expect([wrapper.get('img').attributes('src'), hidden(wrapper), wrapper.find('button').exists()]).toEqual([SOURCE, false, false]);
  });
});
