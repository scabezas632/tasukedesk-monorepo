// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { contextMenuTriggers, isMenuKey } from '../context-menu';
import type { MenuOpener } from '../context-menu';

/** Timers the test runs by hand, so a long press is a fact of the test and not of the clock. */
function manualTimers() {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    schedule: (run: () => void): number => {
      next += 1;
      pending.set(next, run);
      return next;
    },
    cancel: (id: number): void => void pending.delete(id),
    elapse: (): void => {
      const runs = [...pending.values()];
      pending.clear();
      for (const run of runs) run();
    },
    pending: (): number => pending.size,
  };
}

/** The row or card the triggers hang from, with the link that opens the ticket, and an event as the browser sends it there. */
function host() {
  const root = document.createElement('div');
  const link = document.createElement('a');
  link.dataset.part = 'number';
  link.href = '/inbox/t1';
  root.append(link);
  document.body.append(root);
  return { root, link };
}
/** An event as the browser sends it to the row; it records whether a listener cancelled it or stopped it. */
const pointer = (type: string, init: { x?: number; y?: number; pointerType?: string; target: Element; currentTarget: Element; isPrimary?: boolean; shiftKey?: boolean }) => {
  const event = {
    type,
    shiftKey: init.shiftKey ?? false,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
    pointerType: init.pointerType ?? 'touch',
    isPrimary: init.isPrimary ?? true,
    target: init.target,
    currentTarget: init.currentTarget,
    defaultPrevented: false,
    stopped: false,
    preventDefault: () => void (event.defaultPrevented = true),
    stopPropagation: () => void (event.stopped = true),
  };
  return event as unknown as PointerEvent & { stopped: boolean };
};
/** A key pressed on the row, recording whether a listener cancelled it. */
const key = (init: { key: string; shiftKey?: boolean; target: Element; currentTarget: Element }) => {
  const event = { shiftKey: false, ...init, defaultPrevented: false, preventDefault: () => void (event.defaultPrevented = true) };
  return event as unknown as KeyboardEvent;
};

function setup() {
  const timers = manualTimers();
  const open = vi.fn<MenuOpener>();
  const triggers = contextMenuTriggers(open, { schedule: timers.schedule, cancel: timers.cancel });
  return { timers, open, triggers, ...host() };
}

describe('the keys that open a context menu', () => {
  it('are Shift+F10 and the ContextMenu key, and nothing else', () => {
    expect(isMenuKey({ key: 'F10', shiftKey: true })).toBe(true);
    expect(isMenuKey({ key: 'ContextMenu', shiftKey: false })).toBe(true);
    expect(isMenuKey({ key: 'F10', shiftKey: false })).toBe(false);
    expect(isMenuKey({ key: 'Enter', shiftKey: true })).toBe(false);
  });
});

describe('opening the menu of a row', () => {
  it('replaces the browser menu on a right click, at the pointer, giving the focus back to the link of the row', () => {
    const { open, triggers, root, link } = setup();
    const event = pointer('contextmenu', { x: 40, y: 60, pointerType: 'mouse', target: link, currentTarget: root });
    triggers.contextmenu(event);
    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith({ x: 40, y: 60 }, link);
  });

  it('leaves the browser menu to a right click with Shift held', () => {
    const { open, triggers, root, link } = setup();
    const event = pointer('contextmenu', { x: 40, y: 60, pointerType: 'mouse', target: link, currentTarget: root, shiftKey: true });
    triggers.contextmenu(event);
    expect(event.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('keeps the browser menu away from Shift+F10, even when the browser sends its own contextmenu with Shift held after it', () => {
    const { open, triggers, root, link } = setup();
    triggers.keydown(key({ key: 'F10', shiftKey: true, target: link, currentTarget: root }));
    const native = pointer('contextmenu', { pointerType: 'mouse', target: link, currentTarget: root, shiftKey: true });
    triggers.contextmenu(native);
    expect(native.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledOnce();
    const later = pointer('contextmenu', { pointerType: 'mouse', target: link, currentTarget: root, shiftKey: true });
    triggers.pointerdown(pointer('pointerdown', { pointerType: 'mouse', target: link, currentTarget: root }));
    triggers.contextmenu(later);
    expect(later.defaultPrevented).toBe(false); // a later Shift+right click still gets the browser menu
  });

  it('opens from the keyboard with Shift+F10 or the ContextMenu key, under its button', () => {
    const { open, triggers, root, link } = setup();
    const event = key({ key: 'F10', shiftKey: true, target: link, currentTarget: root });
    triggers.keydown(event);
    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith(undefined, link);
    triggers.keydown(key({ key: 'Enter', target: link, currentTarget: root }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('leaves alone what happens inside the menu itself', () => {
    const { open, triggers, root } = setup();
    const panel = document.createElement('div');
    panel.dataset.part = 'menu-panel';
    const item = document.createElement('button');
    panel.append(item);
    root.append(panel);
    triggers.contextmenu(pointer('contextmenu', { pointerType: 'mouse', target: item, currentTarget: root }));
    triggers.keydown(key({ key: 'ContextMenu', target: item, currentTarget: root }));
    expect(open).not.toHaveBeenCalled();
  });
});

describe('a long press on a touch screen', () => {
  it('opens the menu where the finger rests, and the tap that ends it does not open the ticket', () => {
    const { timers, open, triggers, root, link } = setup();
    triggers.pointerdown(pointer('pointerdown', { x: 100, y: 200, target: link, currentTarget: root }));
    expect(open).not.toHaveBeenCalled();
    timers.elapse();
    expect(open).toHaveBeenCalledWith({ x: 100, y: 200 }, link);
    triggers.pointerup();
    const click = pointer('click', { target: link, currentTarget: root });
    triggers.click(click);
    expect(click.defaultPrevented).toBe(true);
    expect(click.stopped).toBe(true);
    const next = pointer('click', { target: link, currentTarget: root });
    triggers.click(next); // only that one tap
    expect(next.defaultPrevented).toBe(false);
  });

  it('is not a long press when the finger moves (the list scrolls) or lifts first (a tap opens the ticket)', () => {
    const { timers, open, triggers, root, link } = setup();
    triggers.pointerdown(pointer('pointerdown', { x: 100, y: 200, target: link, currentTarget: root }));
    triggers.pointermove(pointer('pointermove', { x: 102, y: 203, target: link, currentTarget: root })); // a trembling finger is still a press
    expect(timers.pending()).toBe(1);
    triggers.pointermove(pointer('pointermove', { x: 100, y: 240, target: link, currentTarget: root }));
    expect(timers.pending()).toBe(0);
    triggers.pointerdown(pointer('pointerdown', { x: 100, y: 200, target: link, currentTarget: root }));
    triggers.pointercancel(); // the browser took the gesture for a scroll
    triggers.pointerdown(pointer('pointerdown', { x: 100, y: 200, target: link, currentTarget: root }));
    const click = pointer('click', { target: link, currentTarget: root });
    triggers.pointerup();
    triggers.click(click);
    timers.elapse();
    expect(open).not.toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(false);
  });

  it('opens the menu once when the browser also sends its own context menu for the same press', () => {
    const { timers, open, triggers, root, link } = setup();
    triggers.pointerdown(pointer('pointerdown', { x: 100, y: 200, target: link, currentTarget: root }));
    timers.elapse();
    const native = pointer('contextmenu', { x: 100, y: 200, target: link, currentTarget: root });
    triggers.contextmenu(native);
    expect(native.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledOnce();
  });

  it('opens it at once when the browser sends its context menu before the press is long enough, and still swallows the tap', () => {
    const { timers, open, triggers, root, link } = setup();
    triggers.pointerdown(pointer('pointerdown', { x: 100, y: 200, target: link, currentTarget: root }));
    triggers.contextmenu(pointer('contextmenu', { x: 100, y: 200, target: link, currentTarget: root }));
    expect(open).toHaveBeenCalledOnce();
    expect(timers.pending()).toBe(0);
    const click = pointer('click', { target: link, currentTarget: root });
    triggers.click(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it('ignores a mouse or a pen press: only a finger is held', () => {
    const { timers, triggers, root, link } = setup();
    triggers.pointerdown(pointer('pointerdown', { pointerType: 'mouse', target: link, currentTarget: root }));
    expect(timers.pending()).toBe(0);
  });
});
