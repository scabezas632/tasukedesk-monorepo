import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WidgetAppearance } from '../../api/appearance.js';
import '../launcher.js';
import '../my-tickets.js';
import '../ticket-thread.js';
import type { TasukeLauncher } from '../launcher.js';
import type { TasukeTicketThread } from '../ticket-thread.js';
import { resetAppearances } from '../../api/appearance.js';
import { TASU_ART } from '../../brand/tasu-art.js';
import { appearanceCssOf } from '../../theme/appearance-sheet.js';
import { anAppearance, ids, mount, paletteOf, respond, settle, shadow, stubApi, text, ticketView } from './support.js';

const STORAGE_KEY = 'tasuke.widget.appearance:https://desk.example.test|prod-1';
const LOGO = 'https://desk.example.test/v1/widget/logos/p1/aaaa-light';
const DARK_LOGO = 'https://desk.example.test/v1/widget/logos/p1/bbbb-dark';
const noTickets = { 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) };

afterEach(() => {
  document.body.replaceChildren();
  resetAppearances();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const dialog = (element: TasukeLauncher) => shadow(element).querySelector('dialog') as HTMLDialogElement;
async function open(element: TasukeLauncher): Promise<void> {
  shadow(element).querySelector<HTMLButtonElement>('[part~="launcher-button"]')?.click();
  await settle(element);
}
const view = (element: TasukeLauncher) => dialog(element).querySelector('tasuke-my-tickets, tasuke-ticket-thread, tasuke-new-ticket') as HTMLElement;
function fire(element: TasukeLauncher, name: string, detail: unknown): Promise<void> {
  view(element).dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  return settle(element);
}

describe('the product appearance in an element (ADR-0107 points 18 and 19)', () => {
  it('reads the appearance of its product before the customer signs in and writes it into its shadow root', async () => {
    const api = stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ radius: 4 })) });
    const element = document.createElement('tasuke-my-tickets');
    element.setAttribute('api-url', 'https://desk.example.test');
    element.setAttribute('product-key', 'prod-1'); // no getToken yet
    document.body.append(element);
    await settle(element);
    expect(api.appearanceCalls).toHaveLength(1);
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #0f766e;');
    expect(appearanceCssOf(shadow(element))).toContain('--_product-radius: 4px;');
  });

  it('applies the appearance kept from an earlier visit on the first render, while the read is still on its way', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ etag: '"v1"', appearance: anAppearance() }));
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    const element = document.createElement('tasuke-my-tickets');
    element.setAttribute('api-url', 'https://desk.example.test');
    element.setAttribute('product-key', 'prod-1');
    document.body.append(element);
    await (element as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #0f766e;');
  });

  it('stays on the defaults when the read fails', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.problem(404, 'PRODUCT_NOT_FOUND') });
    const element = await mount('tasuke-my-tickets');
    expect(appearanceCssOf(shadow(element))).toBeUndefined();
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
  });
});

describe('the category of Tasu (ADR-0185 §4)', () => {
  const tasuOf = (element: HTMLElement) => shadow(element).querySelector<HTMLImageElement>('img[part~="tasu"]')!;
  const withCategory = (tasuCategory?: string) => stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance(tasuCategory === undefined ? {} : { tasuCategory })) });

  it('asks the API for the image of the category the brand chose', async () => {
    withCategory('construction');
    expect(tasuOf(await mount('tasuke-my-tickets')).src).toBe('https://desk.example.test/v1/widget/tasu/construction/inbox-zero.webp');
  });

  it.each([undefined, 'general'])('shows the image it carries for %s, without asking for anything', async (category) => {
    withCategory(category);
    expect(tasuOf(await mount('tasuke-my-tickets')).src).toBe(TASU_ART.inboxZero);
  });

  it('puts the one it carries in the place of an image that does not load, and tries nothing else after it', async () => {
    withCategory('construction');
    const tasu = tasuOf(await mount('tasuke-my-tickets'));
    tasu.dispatchEvent(new Event('error'));
    expect(tasu.src).toBe(TASU_ART.inboxZero);
    const write = vi.spyOn(tasu, 'src', 'set');
    tasu.dispatchEvent(new Event('error')); // a page whose policy refuses `data:` images too
    expect(write).not.toHaveBeenCalled();
  });
});

type Reply = WidgetAppearance | 'fail' | Promise<WidgetAppearance>;

/** A fetch for the appearance read alone, answered per `origin|product-key`, each in order (the last repeats); a promise holds the read until it settles. */
function appearanceByProduct(replies: Record<string, Reply[]>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname !== '/v1/widget/appearance') return respond.problem(404, 'NOT_FOUND');
      const key = `${url.origin}|${new Headers(input instanceof Request ? input.headers : init?.headers).get('product-key') ?? ''}`;
      calls.push(key);
      const queue = replies[key] ?? ['fail'];
      const reply = queue.length > 1 ? queue.shift() : queue[0];
      if (reply === undefined || reply === 'fail') return respond.problem(404, 'PRODUCT_NOT_FOUND');
      return respond.json(await reply);
    }),
  );
  return calls;
}

function held(): { readonly reply: Promise<WidgetAppearance>; release(appearance: WidgetAppearance): void } {
  let release: (appearance: WidgetAppearance) => void = () => undefined;
  const reply = new Promise<WidgetAppearance>((resolve) => (release = resolve));
  return { reply, release };
}

const DESK = 'https://desk.example.test';
const purple = anAppearance({ colors: { light: paletteOf('#7c3aed'), dark: paletteOf('#a78bfa') } });

describe('following the product as the element changes (ADR-0107 point 18)', () => {
  it('a new product-key stops the old watcher and paints the new product, and clearing it drops the product sheet', async () => {
    const first = held();
    appearanceByProduct({ [`${DESK}|prod-1`]: [first.reply], [`${DESK}|prod-2`]: [purple] });
    const element = await mount('tasuke-my-tickets');
    expect(appearanceCssOf(shadow(element))).toBeUndefined(); // prod-1 is still on its way

    element.setAttribute('product-key', 'prod-2');
    await settle(element);
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #7c3aed;');
    first.release(anAppearance()); // prod-1 answers late: it no longer concerns this element
    await settle(element);
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #7c3aed;');

    element.removeAttribute('product-key');
    await settle(element);
    expect(appearanceCssOf(shadow(element))).toBeUndefined();
  });

  it('a new api-url reads that API: a product it does not know there leaves the defaults', async () => {
    const calls = appearanceByProduct({ [`${DESK}|prod-1`]: [anAppearance()] });
    const element = await mount('tasuke-my-tickets');
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #0f766e;');
    element.setAttribute('api-url', 'https://other.example.test');
    await settle(element);
    expect(calls).toEqual([`${DESK}|prod-1`, 'https://other.example.test|prod-1']);
    expect(appearanceCssOf(shadow(element))).toBeUndefined();
  });

  it('a detached element hears nothing, and back in the page it takes what the page learnt meanwhile', async () => {
    const read = held();
    const calls = appearanceByProduct({ [`${DESK}|prod-1`]: [read.reply] });
    const element = await mount('tasuke-my-tickets');
    element.remove();
    read.release(anAppearance());
    await settle(element);
    expect(appearanceCssOf(shadow(element))).toBeUndefined();
    document.body.append(element);
    await settle(element);
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #0f766e;');
    expect(calls).toHaveLength(1);
  });

  it('back in the page after a failed read, it reads again and paints the answer', async () => {
    const calls = appearanceByProduct({ [`${DESK}|prod-1`]: ['fail', anAppearance()] });
    const element = await mount('tasuke-my-tickets');
    expect(appearanceCssOf(shadow(element))).toBeUndefined();
    element.remove();
    document.body.append(element);
    await settle(element);
    expect(calls).toHaveLength(2);
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #0f766e;');
  });
});

describe('Tasu and the seal (ADR-0107 point 15)', () => {
  it('drops Tasu when the product turns it off, and an explicit tasu attribute wins over the product', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ tasu: false })) });
    const element = await mount('tasuke-my-tickets');
    expect(shadow(element).querySelector('img[part~="tasu"]')).toBeNull();
    expect(text(shadow(element).querySelector('[part~="state"]'))).toContain('Todavía no tienes consultas');
    element.setAttribute('tasu', 'on');
    await settle(element);
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
  });

  it('tasu="off" drops Tasu by itself, and brand="off" stays the master switch', async () => {
    stubApi(noTickets);
    const element = await mount('tasuke-my-tickets', { tasu: 'off' });
    expect(shadow(element).querySelector('img[part~="tasu"]')).toBeNull();
    element.setAttribute('tasu', 'on');
    element.setAttribute('brand', 'off');
    await settle(element);
    expect(shadow(element).querySelector('img[part~="tasu"]')).toBeNull();
  });

  it('seal="off" or a product without the seal leaves a solved request without the stamp, and it still says it is solved', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'SOLVED' })), 'GET /v1/widget/appearance': respond.json(anAppearance({ seal: false })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(shadow(element).querySelector('[part~="seal"]')).toBeNull();
    expect(text(shadow(element).querySelector('[part~="status"]'))).toBe('Resuelto');
    expect(text(shadow(element).querySelector('[part~="case-status-text"]'))).toBe('Si vuelve a pasar, respóndenos aquí y la retomamos.');
    element.setAttribute('seal', 'on');
    await settle(element);
    expect(text(shadow(element).querySelector('[part~="seal"]'))).toBe('済');
    element.setAttribute('seal', 'off');
    await settle(element);
    expect(shadow(element).querySelector('[part~="seal"]')).toBeNull();
  });

  it('the launcher passes tasu and seal to its views', async () => {
    stubApi(noTickets);
    const element = await mount<TasukeLauncher>('tasuke-launcher', { tasu: 'off', seal: 'off' });
    await open(element);
    expect(view(element).getAttribute('tasu')).toBe('off');
    expect(view(element).getAttribute('seal')).toBe('off');
  });
});

describe('the logo in the header (ADR-0107 point 21)', () => {
  const brand = (element: TasukeLauncher) => dialog(element).querySelector('[part~="panel-header"] [part~="brand"]');

  it('shows the product logo in the brand part, at most 32 by 160 px, in place of the Tasuke mark', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ logo: { light: LOGO, dark: LOGO } })) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    const images = brand(element)?.querySelectorAll('img') ?? [];
    expect(brand(element)?.getAttribute('part')).toBe('brand logo');
    expect([...images].map((image) => image.getAttribute('src'))).toEqual([LOGO]); // one picture when both themes share it
    expect(brand(element)?.querySelector('svg')).toBeNull();
  });

  it('keeps the product logo with brand="off": it is the product\'s mark, not Tasuke\'s', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ logo: { light: LOGO, dark: LOGO } })) });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { brand: 'off' });
    await open(element);
    expect(brand(element)?.querySelector('img')?.getAttribute('src')).toBe(LOGO);
  });

  it('carries a logo per theme, the CSS showing the one of the current theme', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ logo: { light: LOGO, dark: DARK_LOGO } })) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    expect(brand(element)?.querySelector('img.logo-light')?.getAttribute('src')).toBe(LOGO);
    expect(brand(element)?.querySelector('img.logo-dark')?.getAttribute('src')).toBe(DARK_LOGO);
  });

  it('falls back to the Tasuke mark without a logo, and to nothing with brand="off"', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance()) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    expect(brand(element)?.querySelector('svg')).not.toBeNull();
    expect(brand(element)?.querySelector('img')).toBeNull();
    element.setAttribute('brand', 'off');
    await settle(element);
    expect(brand(element)).toBeNull();
  });
});

describe('the product name in the header (ADR-0107 point 21)', () => {
  const brand = (element: TasukeLauncher) => dialog(element).querySelector('[part~="panel-header"] [part~="brand"]');
  const named = (overrides: Partial<WidgetAppearance> = {}) => ({ ...anAppearance(overrides), productName: 'Obralia' });

  it('names the product logo with the product name, so the mark is read', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(named({ logo: { light: LOGO, dark: DARK_LOGO } })) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    expect([...(brand(element)?.querySelectorAll('img') ?? [])].map((image) => image.getAttribute('alt'))).toEqual(['Obralia', 'Obralia']);
    expect(brand(element)?.getAttribute('aria-hidden')).toBeNull();
  });

  it('keeps a logo without a name as decoration', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ logo: { light: LOGO, dark: LOGO } })) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    expect(brand(element)?.querySelector('img')?.getAttribute('alt')).toBe('');
    expect(brand(element)?.getAttribute('aria-hidden')).toBe('true');
  });

  it('without a logo: the Tasuke mark with the brand layer on, then the product name as text', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(named()) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    expect(brand(element)?.querySelector('svg')).not.toBeNull();
    element.setAttribute('brand', 'off');
    await settle(element);
    expect(brand(element)?.getAttribute('part')).toBe('brand product-name');
    expect(text(brand(element))).toBe('Obralia');
    expect(brand(element)?.querySelector('svg, img')).toBeNull();
  });
});

describe('a reply that opens a follow-up (ADR-0035)', () => {
  it('moves the launcher to the follow-up, so «Responder» and Back keep naming the header', async () => {
    stubApi({ ...noTickets, [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND'), [`GET /v1/tickets/${ids.b}`]: respond.problem(404, 'TICKET_NOT_FOUND') });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    await fire(element, 'tasuke:reply-sent', { ticketId: ids.b, followUp: true });
    await fire(element, 'tasuke:reply-opened', { ticketId: ids.b });
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Responder');
    await fire(element, 'tasuke:reply-closed', { ticketId: ids.b });
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Soporte');
    expect(view(element).getAttribute('ticket-id')).toBe(ids.b);
  });
});
