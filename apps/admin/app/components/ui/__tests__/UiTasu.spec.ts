// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { usePanelTasu } from '../../../composables/usePanelTasu';
import UiTasu from '../UiTasu.vue';

/** ADR-0185 §3: the panel wears the Tasu of the organization, wherever it shows; a preview says which one it draws. */
describe('Tasu in the panel', () => {
  afterEach(() => usePanelTasu().wear('general'));

  it('is the one of the organization, and follows it at once', async () => {
    const wrapper = mount(UiTasu, { props: { pose: 'searching' } });
    expect(wrapper.attributes('src')).toBe('/brand/tasu-searching.webp');
    usePanelTasu().wear('construction');
    await nextTick();
    expect(wrapper.attributes()).toMatchObject({ src: '/brand/tasu-searching-construction.webp', width: '493', height: '560' });
  });

  it('is the one it is told in a preview, whatever the organization wears', () => {
    usePanelTasu().wear('construction');
    expect(mount(UiTasu, { props: { pose: 'inbox-zero', category: 'general' } }).attributes('src')).toBe('/brand/tasu-inbox-zero.webp');
  });
});
