import { afterEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import type { TasukeLauncher } from '../launcher.js';
import { SCREEN_CAPTURE_EVENT } from '../screen-capture.js';
import { mount, respond, settle, shadow, stubApi } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const button = (element: TasukeLauncher) => shadow(element).querySelector<HTMLButtonElement>('[part~="launcher-button"]') as HTMLButtonElement;
const dialog = (element: TasukeLauncher) => shadow(element).querySelector('dialog') as HTMLDialogElement;
const view = (element: TasukeLauncher) => dialog(element).querySelector('tasuke-my-tickets, tasuke-ticket-thread, tasuke-new-ticket') as HTMLElement;
const hidden = (element: Element) => element.classList.contains('capturing');

/** What a view's picker says around a capture (ADR-0122 §3), from inside its own shadow root. */
function announce(element: TasukeLauncher, phase: 'start' | 'end', settled: Promise<void> = new Promise(() => undefined)): Promise<void> {
  const inner = shadow(view(element)).firstElementChild ?? view(element);
  const detail = phase === 'start' ? { phase, settled } : { phase };
  inner.dispatchEvent(new CustomEvent(SCREEN_CAPTURE_EVENT, { detail, bubbles: true, composed: true }));
  return element.updateComplete.then(() => undefined);
}

describe('<tasuke-launcher> while the screen is captured (ADR-0122 §3)', () => {
  it('hides the pill and the panel from the capture, keeping the dialog open, and shows them again after', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    button(element).click();
    await settle(element);
    expect([hidden(button(element)), hidden(dialog(element))]).toEqual([false, false]);

    await announce(element, 'start');
    expect([hidden(button(element)), hidden(dialog(element))]).toEqual([true, true]);
    expect(dialog(element).open).toBe(true);

    await announce(element, 'end');
    expect([hidden(button(element)), hidden(dialog(element))]).toEqual([false, false]);
    expect(dialog(element).open).toBe(true);
  });

  it('keeps the event to itself: it is internal, not a tasuke:* event, and never reaches the host page', async () => {
    expect(SCREEN_CAPTURE_EVENT.startsWith('tasuke:')).toBe(false);
    const heard = vi.fn();
    document.addEventListener(SCREEN_CAPTURE_EVENT, heard);
    try {
      const element = await anOpenLauncher();
      await announce(element, 'start');
      await announce(element, 'end');
      expect(heard).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener(SCREEN_CAPTURE_EVENT, heard);
    }
  });

  async function anOpenLauncher(): Promise<TasukeLauncher> {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    button(element).click();
    await settle(element);
    return element;
  }

  it('shows them again when the capture is over even if its end never arrives (the picker left the page meanwhile)', async () => {
    const element = await anOpenLauncher();
    let finish: () => void = () => undefined;
    await announce(element, 'start', new Promise<void>((resolve) => (finish = resolve)));
    view(element).remove(); // its `end` would fire on a detached node and reach nobody
    expect(hidden(dialog(element))).toBe(true);
    finish();
    await settle(element);
    expect([hidden(button(element)), hidden(dialog(element))]).toEqual([false, false]);
  });

  it('never stays hidden for good: a capture that never ends gives the panel back after a while', async () => {
    const element = await anOpenLauncher();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await announce(element, 'start');
      expect(hidden(dialog(element))).toBe(true);
      vi.advanceTimersByTime(15_000);
      await element.updateComplete;
      expect([hidden(button(element)), hidden(dialog(element))]).toEqual([false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a capture that ends does not cut short the next one', async () => {
    const element = await anOpenLauncher();
    let finishFirst: () => void = () => undefined;
    await announce(element, 'start', new Promise<void>((resolve) => (finishFirst = resolve)));
    await announce(element, 'end');
    await announce(element, 'start');
    finishFirst(); // the first one's settling arrives late
    await settle(element);
    expect(hidden(dialog(element))).toBe(true);
  });
});
