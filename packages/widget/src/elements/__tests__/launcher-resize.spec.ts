import { afterEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import type { TasukeLauncher } from '../launcher.js';
import { mount, respond, settle, shadow, stubApi } from './support.js';

// ADR-0117: the customer resizes the panel from its top-left corner, and the browser remembers the size per product or group.

const KEY = 'tasuke.widget.panel-size:prod-1';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const dialog = (element: TasukeLauncher) => shadow(element).querySelector('dialog') as HTMLDialogElement;
const handle = (element: TasukeLauncher) => dialog(element).querySelector<HTMLElement>('[part~="resize-handle"]') as HTMLElement;
/** The size the panel is drawn at, when the customer chose one; empty for the initial size. */
const drawn = (element: TasukeLauncher) => [dialog(element).style.getPropertyValue('--_panel-width'), dialog(element).style.getPropertyValue('--_panel-height')];
const stored = (key = KEY) => localStorage.getItem(key);

async function opened(attributes: Record<string, string> = {}): Promise<TasukeLauncher> {
  stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
  const element = await mount<TasukeLauncher>('tasuke-launcher', attributes);
  shadow(element).querySelector<HTMLButtonElement>('[part~="launcher-button"]')?.click();
  await settle(element);
  return element;
}

async function press(element: TasukeLauncher, key: string, shiftKey = false): Promise<void> {
  handle(element).dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
  await settle(element);
}

async function pointer(element: TasukeLauncher, type: string, clientX: number, clientY: number): Promise<void> {
  handle(element).dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX, clientY, bubbles: true }));
  await settle(element);
}

describe('<tasuke-launcher> panel size', () => {
  it('has a resize handle named in the customer\'s language', async () => {
    const element = await opened();
    expect(handle(element).tagName).toBe('BUTTON');
    expect(handle(element).getAttribute('aria-label')).toBe('Cambiar el tamaño del panel');
    const english = await opened({ lang: 'en' });
    expect(handle(english).getAttribute('aria-label')).toBe('Resize the panel');
  });

  it('opens at the initial size while the customer has not chosen one', async () => {
    const element = await opened();
    expect(drawn(element)).toEqual(['', '']);
  });

  it('opens at the size kept by an earlier visit', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 500, height: 600 }));
    const element = await opened();
    expect(drawn(element)).toEqual(['500px', '600px']);
  });

  it('ignores a kept value that is not a size', async () => {
    localStorage.setItem(KEY, '{"width":500}');
    const element = await opened();
    expect(drawn(element)).toEqual(['', '']);
  });

  it('fits a kept size to a smaller window without losing it', async () => {
    // happy-dom's window is 1024 × 768: at most 1024 - 48 wide and 768 - 48 - 72 tall.
    localStorage.setItem(KEY, JSON.stringify({ width: 2000, height: 2000 }));
    const element = await opened();
    expect(drawn(element)).toEqual(['976px', '648px']);
    expect(stored()).toBe('{"width":2000,"height":2000}');
  });

  it('fits the size again when the window changes', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 900, height: 600 }));
    const element = await opened();
    expect(drawn(element)).toEqual(['900px', '600px']);
    vi.stubGlobal('innerWidth', 800);
    window.dispatchEvent(new Event('resize'));
    await settle(element);
    expect(drawn(element)).toEqual(['752px', '600px']);
    expect(stored()).toBe('{"width":900,"height":600}');
  });

  it('grows and shrinks with the arrows, in steps of 1rem or 4rem with Shift, and keeps each change', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 500, height: 600 }));
    const element = await opened();
    await press(element, 'ArrowUp');
    expect(drawn(element)).toEqual(['500px', '616px']);
    expect(stored()).toBe('{"width":500,"height":616}');
    await press(element, 'ArrowLeft', true);
    expect(drawn(element)).toEqual(['564px', '616px']);
    expect(stored()).toBe('{"width":564,"height":616}');
    await press(element, 'ArrowRight');
    await press(element, 'ArrowDown');
    expect(stored()).toBe('{"width":548,"height":600}');
  });

  it('stops at the minimum size', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 330, height: 390 }));
    const element = await opened();
    await press(element, 'ArrowRight', true);
    await press(element, 'ArrowDown', true);
    expect(stored()).toBe('{"width":320,"height":384}');
  });

  it('goes back to the initial size with Home, forgetting the kept one', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 500, height: 600 }));
    const element = await opened();
    await press(element, 'Home');
    expect(drawn(element)).toEqual(['', '']);
    expect(stored()).toBeNull();
  });

  it('goes back to the initial size on a double click, forgetting the kept one', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 500, height: 600 }));
    const element = await opened();
    handle(element).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle(element);
    expect(drawn(element)).toEqual(['', '']);
    expect(stored()).toBeNull();
  });

  it('follows a drag of the handle and keeps the size where it is let go', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 500, height: 600 }));
    const element = await opened();
    await pointer(element, 'pointerdown', 400, 200);
    await pointer(element, 'pointermove', 360, 170);
    expect(drawn(element)).toEqual(['540px', '630px']);
    expect(stored()).toBe('{"width":500,"height":600}'); // kept only when let go
    await pointer(element, 'pointerup', 340, 160);
    expect(drawn(element)).toEqual(['560px', '640px']);
    expect(stored()).toBe('{"width":560,"height":640}');
    await pointer(element, 'pointermove', 100, 100);
    expect(drawn(element)).toEqual(['560px', '640px']); // no longer dragging
  });

  it('goes back to the size from before the drag when the gesture is cancelled, keeping nothing', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 500, height: 600 }));
    const element = await opened();
    await pointer(element, 'pointerdown', 400, 200);
    await pointer(element, 'pointermove', 360, 170);
    expect(drawn(element)).toEqual(['540px', '630px']);
    await pointer(element, 'pointercancel', 340, 160);
    expect(drawn(element)).toEqual(['500px', '600px']);
    expect(stored()).toBe('{"width":500,"height":600}');
    await pointer(element, 'pointermove', 100, 100);
    expect(drawn(element)).toEqual(['500px', '600px']); // no longer dragging
  });

  it('goes back to the initial size when a drag from it is cancelled', async () => {
    const element = await opened();
    await pointer(element, 'pointerdown', 400, 200);
    await pointer(element, 'pointermove', 360, 170);
    await pointer(element, 'pointercancel', 360, 170);
    expect(drawn(element)).toEqual(['', '']);
    expect(stored()).toBeNull();
  });

  it('keeps nothing when the pointer is let go where it was pressed, even after a move event in place', async () => {
    const element = await opened();
    await pointer(element, 'pointerdown', 400, 200);
    await pointer(element, 'pointermove', 400, 200);
    expect(drawn(element)).toEqual(['', '']);
    await pointer(element, 'pointerup', 400, 200);
    expect(drawn(element)).toEqual(['', '']);
    expect(stored()).toBeNull();
  });

  it('stops following the window while detached, and follows it again once reattached', async () => {
    localStorage.setItem(KEY, JSON.stringify({ width: 900, height: 600 }));
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const element = await opened();
    const listener = added.mock.calls.find(([type]) => type === 'resize')?.[1];
    expect(listener).toBeDefined();
    element.remove();
    expect(removed).toHaveBeenCalledWith('resize', listener);
    document.body.append(element);
    await settle(element);
    expect(added.mock.calls.filter(([type, handler]) => type === 'resize' && handler === listener)).toHaveLength(2);
    vi.stubGlobal('innerWidth', 800);
    window.dispatchEvent(new Event('resize'));
    await settle(element);
    expect(drawn(element)).toEqual(['752px', '600px']);
    added.mockRestore();
    removed.mockRestore();
  });

  it('keeps a group\'s size apart from a product\'s', async () => {
    const element = await opened({ 'group-key': 'prod-1' });
    await press(element, 'ArrowUp');
    expect(stored('tasuke.widget.panel-size:group:prod-1')).not.toBeNull();
    expect(stored()).toBeNull();
  });

  it('still resizes for the visit when the browser refuses its storage', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    });
    const element = await opened();
    await press(element, 'ArrowUp', true);
    expect(drawn(element)[1]).not.toBe('');
    await press(element, 'Home');
    expect(drawn(element)).toEqual(['', '']);
  });
});
