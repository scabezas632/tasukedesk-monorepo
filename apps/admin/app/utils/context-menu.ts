import type { Point } from './swipe';

/** Opens a menu at a point (under its own button without one) and gives the focus back to `back` when it closes. */
export type MenuOpener = (point: Point | undefined, back: HTMLElement | null) => void;

/** What a menu that opens at a point exposes to whoever hangs it from a row or a card (`UiMenu`, `TicketContextMenu`). */
export interface MenuHandle {
  readonly openAt: (point?: Point, back?: HTMLElement | null) => Promise<void>;
}

/** A layered `UiMenu`: it also moves its open panel back inside the window when what is in it grew. */
export interface LayerMenuHandle extends MenuHandle {
  readonly fit: () => Promise<void>;
}

/** How long a finger rests before a press is a long press, and how far it may wander meanwhile (beyond it, the list is being scrolled). */
const LONG_PRESS_MS = 500;
const TOLERANCE_PX = 10;

export interface MenuTimers {
  readonly schedule: (run: () => void, ms: number) => number;
  readonly cancel: (id: number) => void;
}

const browserTimers: MenuTimers = {
  schedule: (run, ms) => window.setTimeout(run, ms),
  cancel: (id) => window.clearTimeout(id),
};

/** The keys that open the context menu of what has the focus: Shift+F10 and the ContextMenu key, as in the operating system. */
export const isMenuKey = (event: Pick<KeyboardEvent, 'key' | 'shiftKey'>): boolean => event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);

/** Whether an event comes from inside an open menu panel: what happens there is the menu's own. */
const inPanel = (event: Event): boolean => event.target instanceof Element && event.target.closest('[data-part="menu-panel"]') !== null;
/** The link that opens the ticket of the row (or card) the event reached: the focus goes back to it when the menu closes. */
const linkOf = (event: Event): HTMLElement | null => (event.currentTarget instanceof Element ? event.currentTarget.querySelector<HTMLElement>('[data-part="number"]') : null);

/**
 * The listeners of a row or a card of the inbox that open its context menu, three ways to the same menu: a right click (instead of the browser's menu, which a right click with Shift held still gets), Shift+F10 or the ContextMenu
 * key on the focused row, and a long press of a finger. A long press does not stop the list from scrolling (the finger moving, or the browser cancelling the pointer, is no press),
 * and the tap that ends it is swallowed so it does not open the ticket as well. A touch browser that sends its own `contextmenu` for the same press opens the menu once.
 * `click` belongs on the capture phase, so it runs before the link it swallows.
 */
export function contextMenuTriggers(open: MenuOpener, timers: MenuTimers = browserTimers) {
  let pending: number | undefined;
  let start: Point | undefined;
  /** This press already opened the menu: its tap is swallowed and a late `contextmenu` asks nothing. */
  let pressed = false;
  /** A menu key opened the menu: the `contextmenu` a browser may still send for that key (Shift held, for Shift+F10) is the same opening, not a Shift+right click. */
  let keyed = false;

  function stop(): void {
    if (pending !== undefined) timers.cancel(pending);
    pending = undefined;
  }

  return {
    contextmenu: (event: MouseEvent): void => {
      if (inPanel(event)) return;
      if (keyed) {
        keyed = false;
        event.preventDefault();
        return;
      }
      if (event.shiftKey) return; // Shift+right click keeps the browser's own menu
      event.preventDefault();
      if (pressed) return;
      if (pending !== undefined) {
        stop();
        pressed = true;
      }
      open({ x: event.clientX, y: event.clientY }, linkOf(event));
    },
    keydown: (event: KeyboardEvent): void => {
      if (inPanel(event) || !isMenuKey(event)) return;
      event.preventDefault();
      keyed = true;
      open(undefined, linkOf(event));
    },
    pointerdown: (event: PointerEvent): void => {
      pressed = false;
      keyed = false;
      stop();
      if (event.pointerType !== 'touch' || !event.isPrimary || inPanel(event)) return;
      const point = { x: event.clientX, y: event.clientY };
      const back = linkOf(event);
      start = point;
      pending = timers.schedule(() => {
        pending = undefined;
        pressed = true;
        open(point, back);
      }, LONG_PRESS_MS);
    },
    pointermove: (event: PointerEvent): void => {
      if (pending === undefined || start === undefined) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TOLERANCE_PX) stop();
    },
    pointerup: stop,
    pointercancel: stop,
    click: (event: MouseEvent): void => {
      if (!pressed) return;
      pressed = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

export type ContextMenuTriggers = ReturnType<typeof contextMenuTriggers>;
