// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ShownArticleVideo } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ArticleVideoState } from '../../../utils/article-videos';
import ArticleVideoCard from '../ArticleVideoCard.vue';

const copy = es.dojo.article.video;
const VIDEO: ShownArticleVideo = { id: '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70', duration: 204, coverId: 'i1' };

let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});
type Props = { video?: ShownArticleVideo | null; state?: ArticleVideoState; keeps?: boolean; locked?: boolean; removed?: boolean; error?: string; loses?: string };
function make(props: Props = {}) {
  vi.stubGlobal('useApi', () => () => Promise.reject(new Error('not asked for')));
  const wrapper = mount(ArticleVideoCard, { props: { productId: 'p1', video: null, title: 'Cambiar la clave', fileName: 'cambiar_la-clave.mov', keeps: true, language: 'es', ...props }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}
type W = ReturnType<typeof make>;
const words = (wrapper: W): string => wrapper.text().replace(/\s+/g, ' ');
const buttons = (wrapper: W): string[] => wrapper.findAll('button').map((button) => button.attributes('aria-label') ?? button.text());
const film = (name = 'demo.mp4'): File => new File(['x'], name, { type: 'video/mp4' });
const drag = (wrapper: W, type: string, files: File[] = [film()], types = ['Files']): DragEvent => {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { files, types }, relatedTarget: null }) as unknown as DragEvent;
  wrapper.get('[data-part="article-video-card"]').element.dispatchEvent(event);
  return event;
};

describe('the card of the video of an article (ADR-0179 §4)', () => {
  it('is a strip that offers to add one, chosen or dropped on it', async () => {
    const wrapper = make();
    for (const said of [copy.add, copy.addHint]) expect(words(wrapper)).toContain(said);
    expect(buttons(wrapper)).toEqual([copy.choose]);
    const input = wrapper.get<HTMLInputElement>('[data-part="article-video-input"]');
    const picks = vi.spyOn(input.element, 'click').mockImplementation(() => undefined);
    await wrapper.get('[data-part="article-video-choose"]').trigger('click');
    expect(picks).toHaveBeenCalledOnce();
    const chosen = film();
    Object.defineProperty(input.element, 'files', { value: [chosen], configurable: true });
    await input.trigger('change');
    expect(wrapper.emitted('choose')).toEqual([[chosen]]);

    expect(drag(wrapper, 'dragover').defaultPrevented).toBe(true);
    await flushPromises();
    expect(words(wrapper)).toContain(copy.drop);
    drag(wrapper, 'dragleave');
    await flushPromises();
    expect(words(wrapper)).toContain(copy.add);
    const dropped = film('otro.mkv');
    expect(drag(wrapper, 'drop', [dropped]).defaultPrevented).toBe(true); // or the browser would open it
    expect(wrapper.emitted('choose')).toEqual([[chosen], [dropped]]);
    expect(drag(wrapper, 'dragover', [], ['text/plain']).defaultPrevented).toBe(false);
  });

  it('says how far the one on its way is, and lets the agent give it up', async () => {
    const wrapper = make({ state: { step: 'OPENING', progress: 0 } });
    expect(wrapper.get('[role="status"]').text()).toBe(copy.step.OPENING);
    expect(wrapper.find('[data-part="article-video-progress"]').exists()).toBe(false);
    expect(wrapper.get('progress').attributes('value')).toBeUndefined();
    await wrapper.setProps({ state: { step: 'CONVERTING', progress: 0.456, duration: 90 } });
    expect(wrapper.get('[role="status"]').text()).toBe(copy.step.CONVERTING);
    expect(wrapper.get('[data-part="article-video-progress"]').text().replace(/\s/g, ' ')).toBe('Paso 1 de 2 · 45 %');
    expect(wrapper.get('progress').element.value).toBeCloseTo(0.456);
    expect(words(wrapper)).toContain('cambiar_la-clave.mov');
    expect(words(wrapper)).toContain(copy.keepOpen);
    await wrapper.setProps({ state: { step: 'UPLOADING', progress: 1, duration: 90 } });
    expect(wrapper.get('[data-part="article-video-progress"]').text().replace(/\s/g, ' ')).toBe('Paso 2 de 2 · 100 %');
    expect(buttons(wrapper)).toEqual([copy.cancel]);
    await wrapper.get('[data-part="article-video-cancel"]').trigger('click');
    expect(wrapper.emitted('cancel')).toHaveLength(1);
    expect(drag(wrapper, 'drop').defaultPrevented).toBe(true);
    expect(wrapper.emitted('choose')).toBeUndefined(); // one at a time
  });

  it('suggests to divide one of more than six minutes', async () => {
    const wrapper = make({ state: { step: 'CONVERTING', progress: 0, duration: 361 } });
    expect(words(wrapper)).toContain('Dura 6:01.');
    await wrapper.setProps({ state: { step: 'CONVERTING', progress: 0, duration: 360 } });
    expect(words(wrapper)).not.toContain('Dura');
  });

  it('says why one did not get here, to try again with the same file or to discard it', async () => {
    const wrapper = make({ state: { step: 'FAILED', progress: 0, failure: 'VIDEO_UPLOAD_FAILED' } });
    expect(wrapper.get('[role="alert"]').text()).toBe(es.errors.VIDEO_UPLOAD_FAILED);
    expect(buttons(wrapper)).toEqual([copy.retry, copy.dismiss]);
    expect(words(wrapper)).not.toContain(copy.stays);
    await wrapper.get('[data-part="article-video-retry"]').trigger('click');
    await wrapper.get('[data-part="article-video-cancel"]').trigger('click');
    expect([wrapper.emitted('retry')?.length, wrapper.emitted('cancel')?.length]).toEqual([1, 1]);
    await wrapper.setProps({ state: { step: 'FAILED', progress: 0, failure: 'VIDEO_UNREADABLE' }, video: VIDEO });
    expect(buttons(wrapper)).toEqual([copy.dismiss]); // trying again would end the same way
    expect(words(wrapper)).toContain(copy.stays);
  });

  it('shows the one of the article as it plays, to replace it or take it out', async () => {
    const wrapper = make({ video: VIDEO });
    expect(buttons(wrapper)).toEqual(['Reproducir video 3:24', copy.replace, copy.remove]);
    expect(words(wrapper)).toContain('Dura 3:24.');
    const other = film('nuevo.mp4');
    drag(wrapper, 'drop', [other]);
    expect(wrapper.emitted('choose')).toEqual([[other]]);
    await wrapper.get('[data-part="article-video-remove"]').trigger('click');
    expect(wrapper.emitted('remove')).toHaveLength(1);
  });

  it('asks before another one takes the place of one with something made for it (ADR-0179 §6)', async () => {
    const wrapper = make({ video: VIDEO, loses: 'los subtítulos en español y el audio en inglés' });
    const question = (): HTMLDialogElement => wrapper.get('[data-part="article-video-loses"]').element.closest('dialog')!;
    const other = film('nuevo.mp4');
    drag(wrapper, 'drop', [other]);
    await flushPromises();
    expect([question().open, wrapper.get('[data-part="article-video-loses"]').text()]).toEqual([true, 'Con otro video, el cliente pierde los subtítulos en español y el audio en inglés: son de este.']);
    question().querySelector<HTMLButtonElement>('[data-part="cancel"]')!.click();
    await flushPromises();
    expect([question().open, wrapper.emitted('choose')]).toEqual([false, undefined]);
    drag(wrapper, 'drop', [other]);
    await flushPromises();
    question().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect([question().open, wrapper.emitted('choose')]).toEqual([false, [[other]]]);
  });

  it('offers to put back the one that was just taken out', async () => {
    const wrapper = make({ removed: true });
    expect(words(wrapper)).toContain(copy.removed);
    await wrapper.get('[data-part="article-video-restore"]').trigger('click');
    expect(wrapper.emitted('restore')).toHaveLength(1);
  });

  it('is seen and not changed from another language', () => {
    const wrapper = make({ video: VIDEO, locked: true });
    expect(buttons(wrapper)).toEqual(['Reproducir video 3:24']);
    expect(words(wrapper)).toContain('El mismo video del español');
    expect(words(wrapper)).toContain('Se reemplaza o se quita desde el español.');
    expect(drag(wrapper, 'drop').defaultPrevented).toBe(true);
    expect(wrapper.emitted('choose')).toBeUndefined();
  });

  it('only takes it out where the installation keeps none any more', () => {
    expect(buttons(make({ video: VIDEO, keeps: false }))).toEqual(['Reproducir video 3:24', copy.remove]);
  });

  it('says why the API does not take it', () => {
    const wrapper = make({ video: VIDEO, error: 'Ese video ya no está.' });
    expect(wrapper.get('[role="alert"]').text()).toBe('Ese video ya no está.');
    expect(wrapper.get('[data-part="article-video-card"]').attributes('data-invalid')).toBe('true');
    expect(make({ video: VIDEO }).get('[data-part="article-video-card"]').attributes('data-invalid')).toBeUndefined();
  });

  it('keeps the focus when the button that had it is gone', async () => {
    const wrapper = make({ state: { step: 'UPLOADING', progress: 0.5 } });
    wrapper.get<HTMLButtonElement>('[data-part="article-video-cancel"]').element.focus();
    await wrapper.setProps({ state: undefined });
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('[data-part="article-video-card"]').element);
    (document.activeElement as HTMLElement).blur();
    await wrapper.setProps({ video: VIDEO });
    await flushPromises();
    expect(document.activeElement).toBe(document.body); // it takes it from nobody
  });
});
