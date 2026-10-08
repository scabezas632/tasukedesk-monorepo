// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { WorkflowVersionSummary } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import WorkflowVersions from '../WorkflowVersions.vue';

const summary = (number: number, count = 11): WorkflowVersionSummary => ({ id: `w${String(number)}`, productId: 'p', number, publishedAt: `2026-10-0${String(number)}T10:00:00.000Z`, transitionCount: count });
const versions = [summary(3, 13), summary(2), summary(1)];
const mountList = (props: Partial<InstanceType<typeof WorkflowVersions>['$props']> = {}) =>
  mount(WorkflowVersions, { props: { versions, currentNumber: 3, hasMore: false, loadingMore: false, ...props }, attachTo: document.body });
const row = (wrapper: ReturnType<typeof mountList>, number: number) => wrapper.get(`tr[data-version="${String(number)}"]`);

describe('the versions of the workflow', () => {
  it('lists them as they come, newest first, with when they were published and how many steps they have', () => {
    const wrapper = mountList();
    expect(wrapper.findAll('tbody tr').map((r) => r.get('[data-part="number"]').text())).toEqual(['Versión 3', 'Versión 2', 'Versión 1']);
    expect(row(wrapper, 3).text()).toContain('13 pasos');
    expect(row(wrapper, 3).text()).toContain('3 oct 2026');
    wrapper.unmount();
  });

  it('marks the current one, and every other as replaced by the next, so nothing disappears', () => {
    const wrapper = mountList();
    expect(row(wrapper, 3).get('[data-part="current"]').text()).toBe(es.config.workflow.versions.current);
    expect(row(wrapper, 3).find('[data-part="replaced"]').exists()).toBe(false);
    expect(row(wrapper, 2).get('[data-part="replaced"]').text()).toBe('Reemplazada por la versión 3');
    expect(row(wrapper, 1).get('[data-part="replaced"]').text()).toBe('Reemplazada por la versión 2');
    wrapper.unmount();
  });

  it('reads any version, and compares a superseded one with the current one', async () => {
    const wrapper = mountList();
    await row(wrapper, 2).get('[data-part="read"]').trigger('click');
    await row(wrapper, 1).get('[data-part="compare"]').trigger('click');
    expect(wrapper.emitted('read')).toEqual([[2]]);
    expect(wrapper.emitted('compare')).toEqual([[1]]);
    expect(row(wrapper, 3).find('[data-part="compare"]').exists()).toBe(false); // the current one has nothing newer to be compared with
    wrapper.unmount();
  });

  it('asks for the earlier versions only when there are more, and says if that failed', async () => {
    const wrapper = mountList({ hasMore: true });
    await wrapper.get('[data-part="load-more"]').trigger('click');
    expect(wrapper.emitted('load-more')).toHaveLength(1);
    await wrapper.setProps({ loadMoreError: 'RATE_LIMITED' });
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.RATE_LIMITED);
    await wrapper.setProps({ hasMore: false });
    expect(wrapper.find('[data-part="load-more"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('labels every cell for the phone layout, and says when there are no versions', async () => {
    const wrapper = mountList();
    expect(row(wrapper, 3).findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Versión', 'Situación', 'Publicada', 'Pasos', 'Acciones']);
    await wrapper.setProps({ versions: [] });
    expect(wrapper.text()).toContain(es.config.workflow.versions.empty);
    wrapper.unmount();
  });
});
