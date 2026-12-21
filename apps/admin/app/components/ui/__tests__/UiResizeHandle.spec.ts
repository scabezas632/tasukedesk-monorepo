// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { panelWidthKey } from '../../../utils/panel-width';
import UiResizeHandle from '../UiResizeHandle.vue';

/**
 * ADR-0146. happy-dom lays nothing out, so the browser's answers are arranged: a frame of 1200 px whose last column, the panel, is 480 px (30rem) wide until the handle draws another
 * width. What the drag looks like is proven in the browser (test/resizable-panels.spec.ts).
 */
const FRAME = 1200;
const drawn = (frame: HTMLElement): string => frame.style.getPropertyValue('--panel-width');
const remOf = (frame: HTMLElement): number => Number(/, ([\d.]+)rem,/.exec(drawn(frame))?.[1] ?? 30);

beforeEach(() => {
  window.localStorage.clear();
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    if (element === document.documentElement) return { fontSize: '16px' } as CSSStyleDeclaration;
    if (element instanceof HTMLElement && element.dataset.part === 'frame') return { gridTemplateColumns: `${String(FRAME - remOf(element) * 16)}px ${String(remOf(element) * 16)}px` } as CSSStyleDeclaration;
    return real(element, pseudo);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(FRAME);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const Frame = defineComponent({
  components: { UiResizeHandle },
  props: { open: { type: Boolean, default: true } },
  template: '<div data-part="frame"><UiResizeHandle v-if="open" name="ticket" controls="pane" :min="22" /><aside id="pane" /></div>',
});

function make() {
  const wrapper = mount(Frame, { attachTo: document.body });
  const handle = wrapper.get('[role="separator"]');
  const pointer = (type: string, clientX: number, extra: Record<string, unknown> = {}) => handle.trigger(type, { pointerId: 1, button: 0, clientX, ...extra });
  return { wrapper, handle, pointer, frame: wrapper.element as HTMLElement };
}
const kept = (): string | null => window.localStorage.getItem(panelWidthKey('ticket'));

describe('the handle that resizes a side panel', () => {
  it('is a separator the keyboard reaches, with its name, its panel and the width in pixels between its limits', async () => {
    const { wrapper, handle } = make();
    await nextTick();
    expect(handle.attributes()).toMatchObject({
      'role': 'separator',
      'tabindex': '0',
      'aria-orientation': 'vertical',
      'aria-controls': 'pane',
      'aria-label': es.common.resizePanel.label,
      'title': es.common.resizePanel.help,
      'aria-valuenow': '480',
      'aria-valuemin': '352',
      'aria-valuemax': '720',
    });
    wrapper.unmount();
  });

  it('leaves the first width to the stylesheet until somebody chooses another one', () => {
    const { wrapper, frame } = make();
    expect(drawn(frame)).toBe('');
    expect(kept()).toBeNull();
    wrapper.unmount();
  });

  it('follows the pointer while it is dragged and keeps the width when it is released', async () => {
    const { wrapper, handle, pointer, frame } = make();
    await pointer('pointerdown', 700);
    await pointer('pointermove', 620);
    expect(remOf(frame), '80 px to the left: 5rem wider').toBe(35);
    expect(kept(), 'nothing is kept before the release').toBeNull();
    await pointer('pointerup', 620);
    expect(kept()).toBe('35');
    expect(handle.attributes('aria-valuenow')).toBe('560');
    await pointer('pointermove', 400);
    expect(remOf(frame), 'released, the pointer moves nothing').toBe(35);
    wrapper.unmount();
  });

  it('stops at its limits', async () => {
    const { wrapper, pointer, frame } = make();
    await pointer('pointerdown', 700);
    await pointer('pointermove', 5);
    expect(remOf(frame), 'the list keeps 30rem of the 75').toBe(45);
    await pointer('pointermove', 1190);
    expect(remOf(frame)).toBe(22);
    wrapper.unmount();
  });

  it('keeps nothing from a press that does not move, nor from another button', async () => {
    const { wrapper, pointer, frame } = make();
    await pointer('pointerdown', 700);
    await pointer('pointerup', 700);
    await pointer('pointerdown', 700, { button: 2 });
    await pointer('pointermove', 600);
    expect(drawn(frame)).toBe('');
    expect(kept()).toBeNull();
    wrapper.unmount();
  });

  it('goes back to the width it had when the browser takes the gesture away, or with Escape, which then closes nothing else', async () => {
    const { wrapper, handle, pointer, frame } = make();
    await pointer('pointerdown', 700);
    await pointer('pointermove', 620);
    await pointer('lostpointercapture', 620);
    expect(drawn(frame)).toBe('');
    await pointer('pointerdown', 700);
    await pointer('pointermove', 620);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    handle.element.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(drawn(frame)).toBe('');
    expect(kept()).toBeNull();
    const idle = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    handle.element.dispatchEvent(idle);
    expect(idle.defaultPrevented, 'with no drag, Escape is the page’s').toBe(false);
    wrapper.unmount();
  });

  it('lets the browser drag nothing of its own while it is dragged: a link of the list that grows under the pointer takes no gesture away', async () => {
    const { wrapper, pointer } = make();
    const link = document.body.appendChild(document.createElement('a'));
    const nativeDrag = (): boolean => {
      const event = new Event('dragstart', { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      return !event.defaultPrevented;
    };
    expect(nativeDrag(), 'with no drag of the edge, a link is dragged as ever').toBe(true);
    await pointer('pointerdown', 700);
    await pointer('pointermove', 760);
    expect(nativeDrag()).toBe(false);
    await pointer('pointerup', 760);
    expect(nativeDrag()).toBe(true);
    await pointer('pointerdown', 700);
    wrapper.unmount();
    expect(nativeDrag(), 'gone, it holds nothing').toBe(true);
  });

  it('is resized with the keyboard, and Enter or a double click forget the width', async () => {
    const { wrapper, handle, frame } = make();
    await handle.trigger('keydown', { key: 'ArrowLeft' });
    expect(kept()).toBe('31');
    await handle.trigger('keydown', { key: 'ArrowRight', shiftKey: true });
    expect(kept()).toBe('27');
    await handle.trigger('keydown', { key: 'Enter' });
    expect(kept()).toBeNull();
    expect(drawn(frame)).toBe('');
    await handle.trigger('keydown', { key: 'End' });
    expect(kept()).toBe('45');
    await handle.trigger('dblclick');
    expect(kept()).toBeNull();
    expect(drawn(frame)).toBe('');
    wrapper.unmount();
  });

  it('opens the panel with the width this browser keeps, and leaves the frame as it was when it goes', async () => {
    window.localStorage.setItem(panelWidthKey('ticket'), '36.5');
    const { wrapper, frame } = make();
    expect(remOf(frame)).toBe(36.5);
    await wrapper.setProps({ open: false });
    expect(drawn(frame)).toBe('');
    expect(kept(), 'the choice stays for the next time').toBe('36.5');
    await wrapper.setProps({ open: true });
    expect(remOf(frame)).toBe(36.5);
    wrapper.unmount();
  });
});
