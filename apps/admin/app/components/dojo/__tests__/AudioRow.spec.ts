// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { ArticleAudioHead } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ArticleVideoState } from '../../../utils/article-videos';
import AudioRow from '../AudioRow.vue';

const copy = es.dojo.article;
const VIDEO = { id: 'v1', duration: 90, coverId: null };
const HEAD: ArticleAudioHead = { id: 'a1', videoId: 'v1' };

let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  document.body.innerHTML = '';
});
function make(props: { audio?: ArticleAudioHead | null; state?: ArticleVideoState; keeps?: boolean; error?: string } = {}) {
  const wrapper = mount(AudioRow, { props: { video: VIDEO, language: 'en', original: 'es', audio: null, fileName: 'demo-en.mp3', keeps: true, ...props }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}
type W = ReturnType<typeof make>;
const words = (wrapper: W): string => wrapper.text().replace(/\s+/g, ' ');
const buttons = (wrapper: W): string[] => wrapper.findAll('button').map((button) => button.text());
const press = (wrapper: W, part: string) => wrapper.get(`[data-part="${part}"]`).trigger('click');

describe('the sound of a video in the language of a translation (ADR-0179 §6)', () => {
  it('says what is heard while it is missing, and takes the file of one', async () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="audio-row"]').attributes('aria-label')).toBe('Audio en inglés');
    expect(words(wrapper)).toContain('Falta. Mientras tanto se escucha el español.');
    expect(buttons(wrapper)).toEqual([copy.audio.choose]);
    const input = wrapper.get<HTMLInputElement>('[data-part="audio-input"]');
    const file = new File(['x'], 'demo-en.mp3');
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
    await input.trigger('change');
    expect(wrapper.emitted('choose')).toEqual([[file]]);
  });

  it('says who hears the one there is, which is replaced, or taken out and put back', async () => {
    const wrapper = make({ audio: HEAD });
    expect(words(wrapper)).toContain('Quien lee en inglés escucha este; los demás pueden elegirlo.');
    expect(buttons(wrapper)).toEqual([copy.audio.replace, copy.audio.remove]);
    wrapper.get<HTMLElement>('[data-part="audio-remove"]').element.focus();
    await press(wrapper, 'audio-remove');
    await wrapper.setProps({ audio: null });
    expect([words(wrapper).includes(copy.audio.removed), document.activeElement]).toEqual([true, wrapper.get('[data-part="audio-row"]').element]);
    await press(wrapper, 'audio-restore');
    expect(wrapper.emitted('change')).toEqual([[null], [HEAD]]);
  });

  it('tells one of another video, which nobody hears', () => {
    const wrapper = make({ audio: { id: 'a0', videoId: 'v0' } });
    expect(words(wrapper)).toContain(copy.audio.otherVideo);
    expect(buttons(wrapper)).toEqual([copy.audio.choose]);
  });

  it('says how far one on its way is, which may be given up', async () => {
    const wrapper = make({ state: { step: 'OPENING', progress: 0 } });
    expect([wrapper.get('[role="status"]').text(), wrapper.get('progress').attributes('value'), wrapper.find('[data-part="audio-progress"]').exists()]).toEqual([copy.audio.step.OPENING, undefined, false]);
    await wrapper.setProps({ state: { step: 'UPLOADING', progress: 0.42, duration: 90 } });
    expect([wrapper.get('[role="status"]').text(), wrapper.get('[data-part="audio-progress"]').text().replace(/\s/g, ' ')]).toEqual([copy.audio.step.UPLOADING, 'Paso 2 de 2 · 42 %']);
    expect(words(wrapper)).toContain('demo-en.mp3');
    expect(buttons(wrapper)).toEqual([copy.video.cancel]);
    await press(wrapper, 'audio-cancel');
    expect(wrapper.emitted('cancel')).toHaveLength(1);
  });

  it('says why one did not get here, and tries again only what may still arrive', async () => {
    const wrapper = make({ audio: HEAD, state: { step: 'FAILED', progress: 0, failure: 'VIDEO_UPLOAD_FAILED' } });
    expect(wrapper.get('[data-part="audio-failure"]').text()).toBe(es.errors.VIDEO_UPLOAD_FAILED);
    expect(words(wrapper)).toContain(copy.audio.stays);
    expect(buttons(wrapper)).toEqual([copy.video.retry, copy.video.dismiss]);
    await press(wrapper, 'audio-retry');
    expect(wrapper.emitted('retry')).toHaveLength(1);
    await wrapper.setProps({ state: { step: 'FAILED', progress: 0, failure: 'AUDIO_TOO_LONG', over: 12 } });
    expect(wrapper.get('[data-part="audio-failure"]').text()).toBe('El audio dura 12 segundos más que el video: recórtalo.');
    expect(buttons(wrapper)).toEqual([copy.audio.choose, copy.video.dismiss]);
  });

  it('says why the API does not take it, and offers to upload none where videos are not kept', () => {
    const wrapper = make({ audio: HEAD, error: copy.audio.reasons.AUDIO_NOT_FOUND, keeps: false });
    expect([wrapper.get('[data-part="audio-failure"]').text(), wrapper.get('[data-part="audio-row"]').attributes('data-invalid')]).toEqual([copy.audio.reasons.AUDIO_NOT_FOUND, 'true']);
    expect(buttons(wrapper)).toEqual([copy.audio.remove]);
  });
});
