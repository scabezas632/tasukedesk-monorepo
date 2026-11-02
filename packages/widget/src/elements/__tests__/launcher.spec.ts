import { afterEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import type { TasukeLauncher } from '../launcher.js';
import { ids, mount, respond, settle, shadow, stubApi, text } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const button = (element: TasukeLauncher) => shadow(element).querySelector<HTMLButtonElement>('[part~="launcher-button"]') as HTMLButtonElement;
const dialog = (element: TasukeLauncher) => shadow(element).querySelector('dialog') as HTMLDialogElement;
const view = (element: TasukeLauncher) => dialog(element).querySelector('tasuke-my-tickets, tasuke-ticket-thread, tasuke-new-ticket');
async function open(element: TasukeLauncher): Promise<void> {
  button(element).click();
  await settle(element);
}
function fire(element: TasukeLauncher, name: string, detail: unknown): Promise<void> {
  view(element)?.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  return settle(element);
}

describe('<tasuke-launcher>', () => {
  it('starts closed: a floating button that says what it opens', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    expect(button(element).getAttribute('aria-label')).toBe('Abrir soporte');
    expect(button(element).getAttribute('aria-haspopup')).toBe('dialog');
    expect(button(element).getAttribute('aria-expanded')).toBe('false');
    expect(dialog(element).open).toBe(false);
  });

  it('opens a dialog titled «Soporte» on the customer\'s requests, connected like the launcher', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { lang: 'es', brand: 'off' });
    await open(element);
    expect(dialog(element).open).toBe(true);
    expect(button(element).getAttribute('aria-expanded')).toBe('true');
    expect(text(dialog(element).querySelector(`#${dialog(element).getAttribute('aria-labelledby') ?? ''}`))).toBe('Soporte');
    const list = view(element) as HTMLElement & { getToken: unknown };
    expect(list.tagName).toBe('TASUKE-MY-TICKETS');
    expect(['api-url', 'product-key', 'lang', 'brand'].map((name) => list.getAttribute(name))).toEqual(['https://desk.example.test', 'prod-1', 'es', 'off']);
    expect(list.getToken).toBe((element as unknown as { getToken: unknown }).getToken);
    expect(dialog(element).querySelector('[part~="back"]')).toBeNull();
  });

  it('passes its theme to every view it renders, and follows when it changes', async () => {
    stubApi({
      'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }),
      [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND'),
    });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { theme: 'dark' });
    await open(element);
    expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    expect(view(element)?.getAttribute('theme')).toBe('dark');
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    expect(view(element)?.tagName).toBe('TASUKE-TICKET-THREAD');
    expect(view(element)?.getAttribute('theme')).toBe('dark');
    dialog(element).querySelector<HTMLButtonElement>('[part~="back"]')?.click();
    await settle(element);
    await fire(element, 'tasuke:new-ticket-requested', {});
    expect(view(element)?.tagName).toBe('TASUKE-NEW-TICKET');
    expect(view(element)?.getAttribute('theme')).toBe('dark');
    element.theme = 'auto';
    await settle(element);
    expect(view(element)?.getAttribute('theme')).toBe('auto');
    element.theme = undefined;
    await settle(element);
    expect(view(element)?.hasAttribute('theme')).toBe(false);
  });

  it('gives its views no theme when the host asks for none', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    expect(view(element)?.hasAttribute('theme')).toBe(false);
  });

  it('moves between the list, a request and a new request, with a way back to the list', async () => {
    stubApi({
      'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }),
      [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND'),
      [`GET /v1/tickets/${ids.b}`]: respond.problem(404, 'TICKET_NOT_FOUND'),
    });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    expect(view(element)?.tagName).toBe('TASUKE-TICKET-THREAD');
    expect(view(element)?.getAttribute('ticket-id')).toBe(ids.a);
    const back = dialog(element).querySelector<HTMLButtonElement>('[part~="back"]');
    expect(text(back)).toBe('Mis consultas');
    back?.click();
    await settle(element);
    expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    await fire(element, 'tasuke:new-ticket-requested', {});
    expect(view(element)?.tagName).toBe('TASUKE-NEW-TICKET');
    await fire(element, 'tasuke:ticket-created', { ticketId: ids.b, number: 'OBR-9' });
    expect(view(element)?.tagName).toBe('TASUKE-TICKET-THREAD');
    expect(view(element)?.getAttribute('ticket-id')).toBe(ids.b);
  });

  it('lets the host hear the events of the views', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    const heard: string[] = [];
    document.addEventListener('tasuke:ticket-created', (event) => heard.push(event.type));
    await fire(element, 'tasuke:new-ticket-requested', {});
    await fire(element, 'tasuke:ticket-created', { ticketId: ids.b, number: 'OBR-9' });
    expect(heard).toEqual(['tasuke:ticket-created']);
  });

  it('closes from its close button and opens again where the customer left off', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:new-ticket-requested', {});
    const close = dialog(element).querySelector<HTMLButtonElement>('[part~="close"]');
    expect(close?.getAttribute('aria-label')).toBe('Cerrar');
    close?.click();
    await settle(element);
    expect(dialog(element).open).toBe(false);
    expect(button(element).getAttribute('aria-expanded')).toBe('false');
    await open(element);
    expect(view(element)?.tagName).toBe('TASUKE-NEW-TICKET');
  });

  it('names its button for what it does: open while closed, close while open', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { lang: 'en' });
    expect(button(element).getAttribute('aria-label')).toBe('Open support');
    await open(element);
    expect(button(element).getAttribute('aria-label')).toBe('Close support');
    element.setAttribute('lang', 'es');
    await settle(element);
    expect(button(element).getAttribute('aria-label')).toBe('Cerrar soporte');
  });

  it('still tells the host about a request created while the panel was closing, and shows it on reopening', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({
      'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }),
      'POST /v1/tickets': () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response,
      [`GET /v1/tickets/${ids.b}`]: respond.problem(404, 'TICKET_NOT_FOUND'),
    });
    const heard: unknown[] = [];
    document.addEventListener('tasuke:ticket-created', (event) => heard.push((event as CustomEvent).detail));
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:new-ticket-requested', {});
    const form = view(element) as HTMLElement;
    const message = form.shadowRoot?.querySelector('textarea') as HTMLTextAreaElement;
    message.value = 'Hola';
    message.dispatchEvent(new Event('input'));
    await settle(element);
    form.shadowRoot?.querySelector<HTMLButtonElement>('[part~="submit"]')?.click();
    await settle(element);
    element.hide();
    await settle(element);
    release(respond.json({ id: ids.b, number: 'OBR-9' }, 201));
    await settle(element);
    expect(heard).toEqual([{ ticketId: ids.b, number: 'OBR-9' }]);
    await open(element);
    expect(view(element)?.tagName).toBe('TASUKE-TICKET-THREAD');
    expect(view(element)?.getAttribute('ticket-id')).toBe(ids.b);
  });

  // R3-stale-list-on-reopen: reopening shows the requests as they are now, without losing a request open in the panel.
  it('reads the list again when it reopens on it, and keeps a request that was open', async () => {
    const api = stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }), [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND') });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    element.hide();
    await settle(element);
    await open(element);
    expect(api.calls.filter((call) => call.path.startsWith('/v1/me/tickets'))).toHaveLength(2);
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    element.hide();
    await settle(element);
    await open(element);
    expect(view(element)?.tagName).toBe('TASUKE-TICKET-THREAD');
    expect(api.calls.filter((call) => call.path.startsWith('/v1/me/tickets'))).toHaveLength(2);
  });
});
