// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import WorkflowCompare from '../WorkflowCompare.vue';
import { SOLVED_CHECK, lookup, makeStore, statuses, transition, v1, version } from './fixtures';

const v2 = version(2, [...v1.transitions.filter((t) => !(t.fromStatusId === 'done' && t.toStatusId === 'closed')), transition('closed', 'prog')]);
const v3 = version(3, [...v2.transitions, transition('prog', 'closed')]);

async function open(left: string, right: string) {
  const made = makeStore([structuredClone(v3), structuredClone(v2), structuredClone(v1)]);
  await made.store.load();
  const wrapper = mount(WorkflowCompare, { props: { store: made.store, statuses, lookup, left, right }, attachTo: document.body });
  await flushPromises();
  return { ...made, wrapper };
}

describe('comparing two versions', () => {
  it('offers every published version to either side, the current one marked', async () => {
    const { wrapper } = await open('1', '3');
    const options = wrapper.findAll('[data-part="left"] option').map((o) => o.text());
    expect(options).toEqual(['Versión 3 · Vigente', 'Versión 2', 'Versión 1']);
    expect(wrapper.findAll('[data-part="right"] option').map((o) => o.text())).toEqual([es.config.workflow.compare.rightNone, ...options]);
    wrapper.unmount();
  });

  it('puts the two versions on one grid, a superseded one as readable as the current one', async () => {
    const { wrapper } = await open('1', '3');
    expect(wrapper.get('[data-part="left-label"]').text()).toBe('Versión 1');
    expect(wrapper.get('[data-part="right-label"]').text()).toBe('Versión 3');
    const kinds = Object.fromEntries(wrapper.findAll('tbody tr').map((row) => [row.attributes('data-edge'), row.attributes('data-kind')]));
    expect(kinds).toMatchObject({ 'done>closed': 'removed', 'closed>prog': 'added', 'prog>closed': 'added', 'new>prog': 'same' });
    wrapper.unmount();
  });

  it('reads one version alone when the second side is left empty', async () => {
    const { wrapper } = await open('2', '');
    expect(wrapper.find('[data-part="right-label"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="summary"]').text()).toBe('6 pasos');
    wrapper.unmount();
  });

  it('asks the parent for the other version when a side is changed', async () => {
    const { wrapper } = await open('1', '3');
    await wrapper.get('[data-part="left"] select').setValue('2');
    await wrapper.get('[data-part="right"] select').setValue('');
    expect(wrapper.emitted('update:left')).toEqual([['2']]);
    expect(wrapper.emitted('update:right')).toEqual([['']]);
    wrapper.unmount();
  });

  it('reads again when the sides change, and each version only once', async () => {
    const { wrapper, calls } = await open('1', '3');
    const reads = () => calls.filter((c) => /workflow-versions\/\d+$/.test(c.url)).map((c) => c.url.at(-1));
    expect(reads()).toEqual(['3', '1']); // 3 was read when the screen opened (the current one)
    await wrapper.setProps({ left: '2' });
    await flushPromises();
    expect(reads()).toEqual(['3', '1', '2']);
    expect(wrapper.get('[data-part="left-label"]').text()).toBe('Versión 2');
    await wrapper.setProps({ left: '1' });
    await flushPromises();
    expect(reads()).toEqual(['3', '1', '2']);
    wrapper.unmount();
  });

  it('says why a version could not be read, and reads it again on retry', async () => {
    const { wrapper, published } = await open('1', '3');
    published.shift(); // version 3 vanishes for the next read of an unseen number
    await wrapper.setProps({ left: '9', right: '' });
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    published.unshift(version(9, [transition('new', 'prog', SOLVED_CHECK)]));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="summary"]').text()).toBe('1 pasos');
    wrapper.unmount();
  });

  it('shows the last choice even when the read of an earlier one ends later', async () => {
    let finish: (value: typeof v1) => void = () => undefined;
    const slow = new Promise<typeof v1>((resolve) => (finish = resolve));
    const store = {
      state: { versions: [v3, v2, v1].map((v) => ({ id: v.id, productId: 'p', number: v.number, publishedAt: v.publishedAt, transitionCount: v.transitions.length })), currentNumber: 3 },
      readVersion: (number: number) => (number === 1 ? slow : Promise.resolve(number === 2 ? v2 : v3)),
    };
    const wrapper = mount(WorkflowCompare, { props: { store: store as never, statuses, lookup, left: '1', right: '' }, attachTo: document.body });
    await wrapper.setProps({ left: '2' });
    await flushPromises();
    expect(wrapper.find('tr[data-edge="done>closed"]').exists()).toBe(false); // version 2 has no such step
    finish(v1);
    await flushPromises();
    expect(wrapper.find('tr[data-edge="done>closed"]').exists()).toBe(false); // and the late answer for version 1 does not bring it back
    wrapper.unmount();
  });

  it('says it is loading while another pair is read, instead of showing the old rows under the new headers', async () => {
    let finish: (value: typeof v2) => void = () => undefined;
    const store = {
      state: { versions: [v3, v2, v1].map((v) => ({ id: v.id, productId: 'p', number: v.number, publishedAt: v.publishedAt, transitionCount: v.transitions.length })), currentNumber: 3 },
      readVersion: (number: number) => (number === 2 ? new Promise<typeof v2>((resolve) => (finish = resolve)) : Promise.resolve(number === 1 ? v1 : v3)),
    };
    const wrapper = mount(WorkflowCompare, { props: { store: store as never, statuses, lookup, left: '1', right: '3' }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('table').exists()).toBe(true);
    await wrapper.setProps({ left: '2' });
    await flushPromises();
    expect(wrapper.find('table').exists()).toBe(false); // the rows of 1 and 3 are not the rows of 2 and 3
    expect(wrapper.text()).toContain(es.config.workflow.compare.loading);
    finish(v2);
    await flushPromises();
    expect(wrapper.get('[data-part="left-label"]').text()).toBe('Versión 2');
    expect(wrapper.text()).not.toContain(es.config.workflow.compare.loading);
    wrapper.unmount();
  });

  it('forgets a failure and a read in flight when the sides are cleared', async () => {
    const { wrapper, published } = await open('1', '3');
    published.shift();
    await wrapper.setProps({ left: '9', right: '' });
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    await wrapper.setProps({ left: '', right: '' });
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();

    let finish: (value: typeof v2) => void = () => undefined;
    const store = {
      state: { versions: [], currentNumber: 3 },
      readVersion: () => new Promise<typeof v2>((resolve) => (finish = resolve)),
    };
    const slow = mount(WorkflowCompare, { props: { store: store as never, statuses, lookup, left: '2', right: '' }, attachTo: document.body });
    await flushPromises();
    expect(slow.text()).toContain(es.config.workflow.compare.loading);
    await slow.setProps({ left: '' });
    await flushPromises();
    expect(slow.text()).not.toContain(es.config.workflow.compare.loading);
    finish(v2);
    await flushPromises();
    expect(slow.find('table').exists()).toBe(false);
    slow.unmount();
  });

  it('shows nothing to compare until a version is chosen', async () => {
    const { wrapper } = await open('', '');
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });
});
