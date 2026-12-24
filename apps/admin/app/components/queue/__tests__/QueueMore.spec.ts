// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { observerOf, reach } from '../../../test-support/intersection';
import QueueMore from '../QueueMore.vue';

const paging = (overrides: Record<string, unknown> = {}) => ({ hasMore: true, loadingMore: false, refreshing: false, loadMoreError: undefined, ...overrides });
let wrapper: VueWrapper;
const mountMore = (list = paging(), props: Record<string, unknown> = {}) => (wrapper = mount(QueueMore, { props: { list, ...props }, attachTo: document.body }));
const foot = (): Element => wrapper.get('[data-part="load-more"]').element;
const asked = (): number => wrapper.emitted('load-more')?.length ?? 0;
afterEach(() => wrapper.unmount());

describe('the foot of a list that loads as the agent scrolls', () => {
  it('asks for the next page when the end of the list comes near, with nothing to press', () => {
    mountMore();
    expect(wrapper.find('button').exists()).toBe(false);
    reach(foot(), false);
    expect(asked()).toBe(0);
    reach(foot());
    expect(asked()).toBe(1);
  });

  it('watches ahead of the end, in the element that scrolls: the window, or the column it is given', () => {
    mountMore();
    expect(observerOf(foot())?.options.root).toBeNull();
    expect(observerOf(foot())?.options.rootMargin).toMatch(/^0px 0px [1-9]\d*px 0px$/);
    wrapper.unmount();
    const scroller = document.createElement('div');
    mountMore(paging(), { scroller });
    expect(observerOf(foot())?.options.root).toBe(scroller);
  });

  it('asks for one page at a time, and looks again when it arrives, since a short page can leave the end in sight', async () => {
    mountMore();
    reach(foot());
    await wrapper.setProps({ list: paging({ loadingMore: true }) });
    expect(reach(foot())).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe(es.common.loadingMore);
    await wrapper.setProps({ list: paging() });
    expect(wrapper.get('[role="status"]').text()).toBe('');
    expect(asked()).toBe(1);
    reach(foot());
    expect(asked()).toBe(2);
  });

  it('waits for a refresh of the list, which would drop the request, and looks again after it', async () => {
    mountMore(paging({ refreshing: true }));
    expect(reach(foot())).toBe(false);
    await wrapper.setProps({ list: paging() });
    reach(foot());
    expect(asked()).toBe(1);
  });

  it('stops at a page that could not be loaded, says why, and tries again only when asked', async () => {
    const problem = Object.assign(new Error('x'), { data: { data: { code: 'RATE_LIMITED' } } });
    mountMore(paging({ loadMoreError: problem }));
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.RATE_LIMITED);
    expect(wrapper.find('[data-part="load-more"]').exists()).toBe(false);
    await wrapper.get('button').trigger('click');
    expect(asked()).toBe(1);
    expect(wrapper.get('button').text()).toBe(es.common.retry);
    await wrapper.setProps({ list: paging() });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(reach(foot())).toBe(true);
  });

  it('has nothing to watch once everything is shown, and says so where the list wants it', async () => {
    mountMore(paging({ hasMore: false }), { end: 'No hay más tickets' });
    expect(wrapper.find('[data-part="load-more"]').exists()).toBe(false);
    expect(wrapper.text()).toBe('No hay más tickets');
    await wrapper.setProps({ end: undefined });
    expect(wrapper.text()).toBe('');
  });

  it('stops watching when it goes', () => {
    mountMore();
    const element = foot();
    wrapper.unmount();
    expect(observerOf(element)).toBeUndefined();
  });
});
