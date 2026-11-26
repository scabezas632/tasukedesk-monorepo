import { afterEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import type { TasukeLauncher } from '../launcher.js';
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
function announce(element: TasukeLauncher, phase: 'start' | 'end'): Promise<void> {
  const inner = shadow(view(element)).firstElementChild ?? view(element);
  inner.dispatchEvent(new CustomEvent('tasuke:screen-capture', { detail: { phase }, bubbles: true, composed: true }));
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
});
