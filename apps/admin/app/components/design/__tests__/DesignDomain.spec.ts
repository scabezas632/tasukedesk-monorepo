// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import DesignDomain from '../DesignDomain.vue';

describe('the domain pieces of the catalog', () => {
  it('stamps the demo seal again, with another category, each time the button is pressed', async () => {
    const wrapper = mount(DesignDomain);
    const demo = (): ReturnType<typeof wrapper.get> => wrapper.get('[data-part="restamp"]').element.parentElement!.querySelector('.seal__kanji') as never;
    const before = (demo() as unknown as Element).textContent;
    await wrapper.get('[data-part="restamp"]').trigger('click');
    await flushPromises();
    expect((demo() as unknown as Element).textContent).not.toBe(before);
    expect(wrapper.get('[data-part="restamp"]').element.parentElement!.querySelector('.seal__stamp--press')).not.toBeNull();
  });
});
