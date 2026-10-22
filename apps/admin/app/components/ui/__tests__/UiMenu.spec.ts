// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, nextTick } from 'vue';
import UiMenu from '../UiMenu.vue';

/** Every wrapper is attached to the body, so each one is unmounted after its test: a menu left mounted keeps its listeners on the document and answers the next test's keys and presses. */
const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = '';
});

const menu = (props: Record<string, unknown> = {}) => {
  const wrapper = mount(UiMenu, {
    props: { label: 'Más acciones de Barbara', ...props },
    slots: {
      trigger: 'Más acciones',
      default: `<template #default="{ close }"><button type="button" data-item="one">Uno</button><button type="button" data-item="two" @click="close()">Dos</button><button type="button" data-item="three">Tres</button></template>`,
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
};
const trigger = (wrapper: ReturnType<typeof menu>) => wrapper.get('[data-part="menu-trigger"]');

/** The disclosure of "more actions": a button and, under it, what it opens. It opens in the row (no floating layer a table would clip), closes with Escape or a press outside, and gives the focus back. */
describe('the menu', () => {
  it('is a button that says it opens something, closed at first, with the panel out of the page', () => {
    const wrapper = menu();
    const button = trigger(wrapper);
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(button.attributes('aria-controls')).toBeDefined();
    expect(button.attributes('aria-label')).toBe('Más acciones de Barbara');
    expect(button.attributes('type')).toBe('button');
    expect(button.text()).toBe('Más acciones');
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
  });

  it('opens with a press and points the button at the panel it opens', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    const panel = wrapper.get('[data-part="menu-panel"]');
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('true');
    expect(trigger(wrapper).attributes('aria-controls')).toBe(panel.attributes('id'));
    expect(panel.findAll('button')).toHaveLength(3);
  });

  it('closes with a second press of the button', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await trigger(wrapper).trigger('click');
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
  });

  it('closes with Escape, wherever the focus is in the menu, and gives the focus back to the button', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    const item = wrapper.get('[data-item="two"]');
    (item.element as HTMLElement).focus();
    await item.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger(wrapper).element);
  });

  it('closes with Escape pressed anywhere in the page, and does nothing for Escape while it is closed', async () => {
    const wrapper = menu();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    await trigger(wrapper).trigger('click');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
  });

  it('names the part of its button and the class of its panel as asked, for the screens that style or look for them', async () => {
    const wrapper = menu({ part: 'trigger', panelClass: 'switcher__panel' });
    expect(wrapper.findAll('[data-part="trigger"]')).toHaveLength(1);
    await wrapper.get('[data-part="trigger"]').trigger('click');
    expect(wrapper.get('[data-part="menu-panel"]').classes()).toContain('switcher__panel');
  });

  it('closes with Escape while the focus is on the button itself', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await trigger(wrapper).trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
  });

  it('closes with a press outside, and does not steal the focus from what was pressed', async () => {
    const wrapper = menu();
    const outside = document.createElement('input');
    document.body.append(outside);
    await trigger(wrapper).trigger('click');
    outside.focus();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    expect(document.activeElement).toBe(outside);
  });

  it('stays open for a press inside the menu', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    wrapper.get('[data-item="one"]').element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(true);
  });

  it('lets an item close the menu when it has done its work, through the `close` the panel is given, and returns the focus', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await wrapper.get('[data-item="two"]').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger(wrapper).element);
  });

  it('is opened and closed from outside with v-model:open, and says when the user does it, so a screen can keep one open at a time', async () => {
    const wrapper = menu({ open: false });
    await trigger(wrapper).trigger('click');
    expect(wrapper.emitted('update:open')).toEqual([[true]]);
    await wrapper.setProps({ open: true });
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(true);
    await wrapper.setProps({ open: false });
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    await wrapper.setProps({ open: true });
    await trigger(wrapper).trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
  });

  it('stays as its owner says when it is controlled: a press asks to open, and it opens only when the owner agrees', async () => {
    const wrapper = menu({ open: false });
    await trigger(wrapper).trigger('click');
    expect(wrapper.emitted('update:open')).toEqual([[true]]);
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false); // the owner did not change `open`
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('false');
    await wrapper.setProps({ open: true });
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(true);
    await trigger(wrapper).trigger('click');
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(true); // asked to close, not closed by itself
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
  });

  it('lets go of every listener it put on the document when it is unmounted', () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const wrapper = menu();
    const mine = added.mock.calls.filter(([type]) => type === 'pointerdown' || type === 'keydown');
    expect(mine.length).toBeGreaterThan(0);
    wrapper.unmount();
    for (const [type, listener] of mine) expect(removed.mock.calls.some(([t, l]) => t === type && l === listener), `${String(type)} stays on the document`).toBe(true);
    added.mockRestore();
    removed.mockRestore();
  });

  it('moves the focus between the items with the arrows, and to the ends with Home and End, without leaving the menu', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    const [one, two, three] = ['one', 'two', 'three'].map((name) => wrapper.get(`[data-item="${name}"]`));
    (one!.element as HTMLElement).focus();
    await one!.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(two!.element);
    await two!.trigger('keydown', { key: 'ArrowDown' });
    await three!.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(one!.element); // around
    await one!.trigger('keydown', { key: 'ArrowUp' });
    expect(document.activeElement).toBe(three!.element);
    await three!.trigger('keydown', { key: 'Home' });
    expect(document.activeElement).toBe(one!.element);
    await one!.trigger('keydown', { key: 'End' });
    expect(document.activeElement).toBe(three!.element);
  });

  it('moves the focus into the menu from the button with ArrowDown, opening it first when it is closed', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('keydown', { key: 'ArrowDown' });
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(true);
    expect(document.activeElement).toBe(wrapper.get('[data-item="one"]').element);
  });

  it('puts the focus on the first thing in the panel when it opens, if it is asked to (a search box, say)', async () => {
    const wrapper = menu({ focusOnOpen: true });
    await trigger(wrapper).trigger('click');
    await nextTick();
    expect(document.activeElement).toBe(wrapper.get('[data-item="one"]').element);
  });

  it('leaves the focus on the button when it opens, unless it is asked to move it', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await nextTick();
    expect(document.activeElement).not.toBe(wrapper.get('[data-item="one"]').element);
  });

  it('can float its panel under the button when the screen has room for a layer, or keep it in the flow (the default)', async () => {
    const inline = menu();
    await trigger(inline).trigger('click');
    expect(inline.get('[data-part="menu-panel"]').classes()).not.toContain('menu__panel--floating');
    const floating = menu({ floating: true });
    await trigger(floating).trigger('click');
    expect(floating.get('[data-part="menu-panel"]').classes()).toContain('menu__panel--floating');
  });

  it('says what kind of popup it opens, for assistive technology', () => {
    expect(trigger(menu()).attributes('aria-haspopup')).toBe('true');
    expect(trigger(menu({ haspopup: 'listbox' })).attributes('aria-haspopup')).toBe('listbox');
  });

  it('says no popup at all with `haspopup="false"`: a group of checkboxes is not a menu', () => {
    expect(trigger(menu({ haspopup: 'false' })).attributes()).not.toHaveProperty('aria-haspopup');
  });

  it('closes, gives the focus back to the button and only then runs a chosen action, so a dialog it opens hands the focus back to the button', async () => {
    let focusedWhenRun: Element | null = null;
    const act = vi.fn(() => void (focusedWhenRun = document.activeElement));
    const Host = defineComponent({
      components: { UiMenu },
      setup: () => ({ act }),
      template: `<UiMenu label="Más acciones de Barbara"><template #trigger>⋯</template><template #default="{ choose }"><button type="button" data-item="act" @click="choose(act)">Hacer</button></template></UiMenu>`,
    });
    const wrapper = mount(Host, { attachTo: document.body });
    mounted.push(wrapper);
    await wrapper.get('[data-part="menu-trigger"]').trigger('click');
    await wrapper.get('[data-item="act"]').trigger('click');
    await flushPromises();
    expect(act).toHaveBeenCalledOnce();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    expect(focusedWhenRun).toBe(wrapper.get('[data-part="menu-trigger"]').element);
  });
});
