// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { TagView } from '../../../utils/tags';
import TagLine from '../TagLine.vue';

const tag = (id: string, name = id): TagView => ({ id, name, color: null, archived: false });
const FIVE = ['facturas', 'pdf', 'error 504', 'región norte', 'reincidente'].map((name) => tag(name));

/** How many chips the first line takes: happy-dom lays nothing out, so where each chip falls is said here. */
let room = Infinity;
let resized: Array<() => void> = [];
const line = (props: Record<string, unknown> = {}) => mount(TagLine, { props: { tags: FIVE, label: 'Etiquetas del ticket', ...props }, attachTo: document.body });
const inSight = (wrapper: ReturnType<typeof line>) => wrapper.findAll('[data-part="tag"]').filter((chip) => !chip.classes('tags__chip--folded')).map((chip) => chip.get('[data-part="tag-name"]').text());
const toggle = (wrapper: ReturnType<typeof line>) => wrapper.find('[data-part="tags-toggle"]');

beforeEach(() => {
  room = Infinity;
  resized = [];
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    const index = [...(this.parentElement?.children ?? [])].indexOf(this);
    return Math.floor(index / room) * 34;
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback);
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('the tags on one line', () => {
  it('shows them all, with nothing to unfold, when they fit', async () => {
    const wrapper = line();
    await nextTick();
    expect(inSight(wrapper)).toHaveLength(5);
    expect(toggle(wrapper).exists()).toBe(false);
  });

  it('keeps what does not fit behind «+N más», out of sight and of the Tab order', async () => {
    room = 2;
    const wrapper = line({ removable: true });
    await nextTick();
    expect(inSight(wrapper)).toEqual(['facturas', 'pdf']);
    expect(toggle(wrapper).text()).toBe(es.tags.line.more.replace('{count}', '3'));
    expect(toggle(wrapper).attributes('aria-label')).toBe(es.tags.line.moreLabel.replace('{count}', '3'));
    expect(toggle(wrapper).attributes('aria-label')).toContain(toggle(wrapper).text()); // WCAG 2.5.3: the name says what is read
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false');
    expect(document.getElementById(toggle(wrapper).attributes('aria-controls')!)?.tagName).toBe('UL');
  });

  it('unfolds the rest in place and folds them again', async () => {
    room = 2;
    const wrapper = line();
    await nextTick();
    await toggle(wrapper).trigger('click');
    expect(inSight(wrapper)).toHaveLength(5);
    expect(toggle(wrapper).text()).toBe(es.tags.line.less);
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('true');
    await toggle(wrapper).trigger('click');
    expect(inSight(wrapper)).toEqual(['facturas', 'pdf']);
  });

  it('counts again when its width changes and when the tags do', async () => {
    room = 2;
    const wrapper = line();
    await nextTick();
    room = 4;
    for (const callback of resized) callback();
    await nextTick();
    expect(inSight(wrapper)).toHaveLength(4);
    expect(toggle(wrapper).text()).toBe(es.tags.line.more.replace('{count}', '1'));
    await wrapper.setProps({ tags: FIVE.slice(0, 3) });
    await nextTick();
    expect(inSight(wrapper)).toHaveLength(3);
    expect(toggle(wrapper).exists()).toBe(false);
  });

  it('opens folded for the next tags once the ones it unfolded all fit', async () => {
    room = 2;
    const wrapper = line();
    await nextTick();
    await toggle(wrapper).trigger('click');
    await wrapper.setProps({ tags: FIVE.slice(0, 2) });
    await nextTick();
    await wrapper.setProps({ tags: FIVE });
    await nextTick();
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false');
  });

  it('keeps the whole of a name at hand, asks to take a tag away and offers no list without tags', async () => {
    const long = 'descarga de documentos tributarios electrónicos';
    const wrapper = line({ tags: [tag('t1', long)], removable: true });
    expect(wrapper.get('[data-part="tag-name"]').attributes('title')).toBe(long);
    await wrapper.get('[data-part="remove-tag"]').trigger('click');
    expect(wrapper.emitted('remove')).toEqual([['t1']]);
    await wrapper.setProps({ tags: [] });
    expect(wrapper.find('ul').exists()).toBe(false);
  });
});
