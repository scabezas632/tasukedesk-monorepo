import { afterEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import type { TasukeLauncher } from '../launcher.js';
import { ids, listItem, mount, respond, settle, shadow, stubApi, text, ticketView } from './support.js';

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
  it('starts closed: a pill that says «Ayuda» and what it opens', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    expect(text(button(element))).toBe('Ayuda');
    expect(button(element).getAttribute('aria-label')).toBe('Abrir ayuda'); // the visible word is in the name (WCAG 2.5.3)
    expect(button(element).querySelector('[part~="launcher-count"]')).toBeNull();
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
    expect(['api-url', 'product-key', 'lang', 'brand', 'layout'].map((name) => list.getAttribute(name))).toEqual(['https://desk.example.test', 'prod-1', 'es', 'off', 'home']);
    expect(list.getToken).toBe((element as unknown as { getToken: unknown }).getToken);
    expect(dialog(element).querySelector('[part~="back"]')).toBeNull();
  });

  // ADR-0118 §8 and §10: the host names the page a request comes from on the launcher, and its form sends it.
  it('passes its source-page to the form, and follows when it changes', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { 'source-page': '/obras/:id' });
    await open(element);
    expect(view(element)?.hasAttribute('source-page')).toBe(false); // only the form sends it
    await fire(element, 'tasuke:new-ticket-requested', {});
    expect(view(element)?.tagName).toBe('TASUKE-NEW-TICKET');
    expect(view(element)?.getAttribute('source-page')).toBe('/obras/:id');
    element.setAttribute('source-page', '/obras/:id/planos');
    await settle(element);
    expect(view(element)?.getAttribute('source-page')).toBe('/obras/:id/planos');
    element.removeAttribute('source-page');
    await settle(element);
    expect(view(element)?.hasAttribute('source-page')).toBe(false);
  });

  // ADR-0118 §7, §8 and §10: the host suggests values and sends context through the launcher, and its form uses them.
  it('passes its field-values and context to the form, and follows setFieldValues and setContext', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { 'field-values': '{"projectId":"prj_123"}', context: '{"appVersion":"4.2.1"}' });
    await open(element);
    await fire(element, 'tasuke:new-ticket-requested', {});
    const form = () => view(element) as HTMLElement & { fieldValues: unknown; context: unknown };
    expect(form().tagName).toBe('TASUKE-NEW-TICKET');
    expect(form().fieldValues).toEqual({ projectId: 'prj_123' });
    expect(form().context).toEqual({ appVersion: '4.2.1' });
    element.setFieldValues({ projectId: 'prj_456' });
    element.setContext({ appVersion: '4.2.2', module: 'planos' });
    await settle(element);
    expect(form().fieldValues).toEqual({ projectId: 'prj_456' });
    expect(form().context).toEqual({ appVersion: '4.2.2', module: 'planos' });
    element.setAttribute('context', 'not json');
    await settle(element);
    expect(form().context).toBeUndefined();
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
    expect(text(back)).toBe('Volver');
    back?.click();
    await settle(element);
    expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    expect(view(element)?.getAttribute('layout')).toBe('home');
    await fire(element, 'tasuke:new-ticket-requested', {});
    expect(view(element)?.tagName).toBe('TASUKE-NEW-TICKET');
    expect(view(element)?.getAttribute('layout')).toBe('panel');
    // ADR-0107 point 9: a sent request stays on its confirmation, which offers the request and the way home.
    await fire(element, 'tasuke:ticket-created', { ticketId: ids.b, number: 'OBR-9' });
    expect(view(element)?.tagName).toBe('TASUKE-NEW-TICKET');
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.b });
    expect(view(element)?.tagName).toBe('TASUKE-TICKET-THREAD');
    expect(view(element)?.getAttribute('ticket-id')).toBe(ids.b);
    dialog(element).querySelector<HTMLButtonElement>('[part~="back"]')?.click();
    await settle(element);
    expect(view(element)?.getAttribute('layout')).toBe('home');
  });

  it('names the header «Nueva consulta» on the form, and goes home when the confirmation asks for it', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:all-tickets-requested', {});
    await fire(element, 'tasuke:new-ticket-requested', {});
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Nueva consulta');
    expect(dialog(element).querySelector('[part~="back"]')).not.toBeNull();
    await fire(element, 'tasuke:home-requested', {});
    expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    expect(view(element)?.getAttribute('layout')).toBe('home'); // home, also for a form opened from the full list
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Soporte');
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
    expect(button(element).getAttribute('aria-label')).toBe('Open help');
    expect(text(button(element))).toBe('Help');
    await open(element);
    expect(button(element).getAttribute('aria-label')).toBe('Close help');
    element.setAttribute('lang', 'es');
    await settle(element);
    expect(button(element).getAttribute('aria-label')).toBe('Cerrar ayuda');
    expect(text(button(element))).toBe('Cerrar');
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
    expect(view(element)).toBe(form); // nothing is lost: the same view, now on its confirmation
    expect(text(form.shadowRoot?.querySelector('[part~="sent"] h2'))).toBe('Enviamos tu consulta OBR-9');
  });

  // ADR-0195 §2: a modal question left open inside a closed panel would keep the page of the host inert.
  it('closes the question about a download with the panel', async () => {
    const locked = { id: ids.m3, filename: 'planos.zip', contentType: 'application/zip', size: 10, scanStatus: 'UNSCANNABLE', expiredAt: null };
    const message = { id: ids.m2, author: 'SUPPORT', body: 'Los planos', createdAt: '2026-10-13T11:02:00.000Z', attachments: [locked] };
    stubApi({
      'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }),
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'OPEN', messages: [message] as never })),
    });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    await settle(element);
    const thread = view(element) as HTMLElement;
    thread.shadowRoot?.querySelector<HTMLButtonElement>('[part~="file-download"]')?.click();
    await settle(element);
    const question = thread.shadowRoot?.querySelector<HTMLDialogElement>('[part~="download-question"]');
    expect(question?.open).toBe(true);
    element.hide();
    await settle(element);
    expect(question?.open).toBe(false);
  });

  // R3-stale-list-on-reopen: reopening shows the requests as they are now, without losing a request open in the panel.
  it('reads the list again when it reopens on it, and keeps a request that was open', async () => {
    const api = stubApi({
      'GET /v1/me/tickets': [respond.json({ items: [], nextCursor: null }), respond.json({ items: [], nextCursor: null }), respond.json({ items: [listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')], nextCursor: null })],
      [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND'),
    });
    const element = await mount<TasukeLauncher>('tasuke-launcher'); // 1st answer: the count of the pill
    await open(element); // 2nd: the home
    const home = view(element) as HTMLElement;
    expect(home.shadowRoot?.querySelectorAll('[part~="ticket"]')).toHaveLength(0);
    element.hide();
    await settle(element);
    await open(element); // the count again on closing, then the home again: the request opened elsewhere
    expect(home.shadowRoot?.querySelectorAll('[part~="ticket"]')).toHaveLength(1);
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    const lists = () => api.calls.filter((call) => call.method === 'GET' && call.path.startsWith('/v1/me/tickets')).length;
    const listsBefore = lists();
    element.hide();
    await settle(element);
    expect(lists()).toBe(listsBefore + 1); // closing reads the count of the pill once
    await open(element);
    expect(view(element)?.tagName).toBe('TASUKE-TICKET-THREAD');
    expect(lists()).toBe(listsBefore + 1); // and reopening on a request reads no list: show() promises to keep it as it was
  });

  // The pill already read the first page: the home shows it at once, no skeleton, and reads it again quietly.
  it('opens on the requests the pill already read, while it reads them again', async () => {
    let release: (response: Response) => void = () => undefined;
    const first = respond.json({ items: [listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')], nextCursor: null });
    stubApi({ 'GET /v1/me/tickets': [first, () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response] });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    const home = view(element) as HTMLElement;
    expect(home.shadowRoot?.querySelector('[part~="skeleton"]')).toBeNull();
    expect(home.shadowRoot?.querySelectorAll('[part~="ticket"]')).toHaveLength(1);
    release(respond.json({ items: [listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z'), listItem(ids.b, 'OBR-2', '2026-10-15T10:00:00.000Z')], nextCursor: null }));
    await settle(element);
    expect(home.shadowRoot?.querySelectorAll('[part~="ticket"]')).toHaveLength(2);
  });

  it('reads the first page once when the panel opens while the pill is still reading it', async () => {
    let release: (response: Response) => void = () => undefined;
    const api = stubApi({ 'GET /v1/me/tickets': () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    const home = view(element) as HTMLElement;
    expect(home.shadowRoot?.querySelector('[part~="skeleton"]')).not.toBeNull();
    release(respond.json({ items: [listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' })], nextCursor: null }));
    await settle(element);
    expect(api.calls.filter((call) => call.path.startsWith('/v1/me/tickets'))).toHaveLength(1);
    expect(home.shadowRoot?.querySelectorAll('[part~="waiting-ticket"]')).toHaveLength(1);
  });

  // ADR-0107 point 8: the pill counts the requests in WAITING_CUSTOMER, from the list the API already exposes.
  it('counts the requests waiting for the customer on the pill, and says so in its name', async () => {
    stubApi({
      'GET /v1/me/tickets': respond.json({
        items: [
          listItem(ids.a, 'OBR-3', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' }),
          listItem(ids.b, 'OBR-2', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'OPEN' }),
          listItem(ids.c, 'OBR-1', '2026-10-12T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' }),
        ],
        nextCursor: null,
      }),
    });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    expect(text(button(element).querySelector('[part~="launcher-count"]'))).toBe('2');
    expect(button(element).querySelector('[part~="launcher-count"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(button(element).getAttribute('aria-label')).toBe('Abrir ayuda: 2 consultas esperan tu respuesta');
    await open(element);
    expect(button(element).querySelector('[part~="launcher-count"]')).toBeNull();
  });

  it('names one waiting request in the singular, and reads the count again when the panel closes', async () => {
    const one = respond.json({ items: [listItem(ids.a, 'OBR-3', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' })], nextCursor: null });
    const none = respond.json({ items: [listItem(ids.a, 'OBR-3', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'OPEN' })], nextCursor: null });
    stubApi({ 'GET /v1/me/tickets': [one, one, none] });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    expect(button(element).getAttribute('aria-label')).toBe('Abrir ayuda: 1 consulta espera tu respuesta');
    await open(element);
    element.hide();
    await settle(element);
    expect(button(element).getAttribute('aria-label')).toBe('Abrir ayuda');
    expect(button(element).querySelector('[part~="launcher-count"]')).toBeNull();
  });

  it('keeps the pill without a count when the count cannot be read', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE') });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    expect(text(button(element))).toBe('Ayuda');
    expect(button(element).getAttribute('aria-label')).toBe('Abrir ayuda');
  });

  // ADR-0107 point 2: the header carries the brand and, on the home only, a greeting and a line that sets the expectation.
  it('greets the customer in the header of the home only, with the brand mark beside the title', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }), [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND') });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    const header = () => dialog(element).querySelector('[part~="panel-header"]');
    expect(text(header()?.querySelector('[part~="greeting"]'))).toBe('Hola, ¿en qué te podemos ayudar?');
    expect(text(header()?.querySelector('[part~="expectation"]'))).toBe('Escríbenos cuando quieras; las respuestas quedan guardadas aquí.');
    expect(header()?.querySelector('[part~="brand"]')?.getAttribute('aria-hidden')).toBe('true');
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    expect(header()?.querySelector('[part~="greeting"]')).toBeNull();
    expect(header()?.querySelector('[part~="back"]')).not.toBeNull();
    expect(text(header()?.querySelector('#launcher-title'))).toBe('Soporte');
  });

  it('leaves the Tasuke mark out of the header with brand="off"', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { brand: 'off' });
    await open(element);
    expect(dialog(element).querySelector('[part~="brand"]')).toBeNull();
    expect(text(dialog(element).querySelector('[part~="greeting"]'))).toBe('Hola, ¿en qué te podemos ayudar?');
  });

  it('goes from the home to all the requests, and back to the home; a request opened there goes back to them', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }), [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND') });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:all-tickets-requested', {});
    expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    expect(view(element)?.hasAttribute('layout')).toBe(false);
    expect(dialog(element).querySelector('[part~="greeting"]')).toBeNull();
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    dialog(element).querySelector<HTMLButtonElement>('[part~="back"]')?.click();
    await settle(element);
    expect(view(element)?.hasAttribute('layout')).toBe(false);
    dialog(element).querySelector<HTMLButtonElement>('[part~="back"]')?.click();
    await settle(element);
    expect(view(element)?.getAttribute('layout')).toBe('home');
    expect(dialog(element).querySelector('[part~="back"]')).toBeNull();
  });

  it('names the header «Consulta enviada» on the confirmation, and focuses the header title when it goes home', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }), 'POST /v1/tickets': respond.json({ id: ids.b, number: 'OBR-9' }, 201) });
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
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Consulta enviada');
    form.shadowRoot?.querySelector<HTMLButtonElement>('[part~="home"]')?.click();
    await settle(element);
    await settle(form as unknown as { updateComplete: Promise<boolean> });
    expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Soporte');
    // The launcher owns focus: it lands on the header title, and the form it left does not pull it back.
    expect(shadow(element).activeElement).toBe(dialog(element).querySelector('#launcher-title'));
    await fire(element, 'tasuke:new-ticket-requested', {});
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Nueva consulta'); // a new form is named again
  });

  // ADR-0107 point 5: «Responder» opens a view of its own; the header names it, and Back returns to the request, draft kept.
  it('names the header «Responder» while the customer replies, and Back returns to the request', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }), [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await open(element);
    await fire(element, 'tasuke:ticket-selected', { ticketId: ids.a });
    const thread = view(element) as HTMLElement;
    expect(thread.getAttribute('layout')).toBe('panel');
    thread.shadowRoot?.querySelector<HTMLButtonElement>('[part~="reply-button"]')?.click();
    await settle(element);
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Responder');
    const box = thread.shadowRoot?.querySelector('textarea') as HTMLTextAreaElement;
    box.value = 'Tengo la 4.12.0';
    box.dispatchEvent(new Event('input'));
    dialog(element).querySelector<HTMLButtonElement>('[part~="back"]')?.click();
    await settle(element);
    await settle(thread as unknown as { updateComplete: Promise<boolean> });
    expect(view(element)).toBe(thread); // still the request
    expect(text(dialog(element).querySelector('#launcher-title'))).toBe('Soporte');
    expect(thread.shadowRoot?.querySelector('textarea')).toBeNull();
    expect(thread.shadowRoot?.activeElement).toBe(thread.shadowRoot?.querySelector('[part~="reply-button"]'));
    thread.shadowRoot?.querySelector<HTMLButtonElement>('[part~="reply-button"]')?.click();
    await settle(element);
    expect((thread.shadowRoot?.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Tengo la 4.12.0');
  });

  // ADR-0170 §4: an article opens over the form, so the header keeps naming the request and its back button returns to the form, not to the home.
  describe('with the articles of the product', () => {
    const article = { id: ids.b, title: 'Cambiar la clave', summary: 'Los pasos', language: 'es' };
    const title = (element: TasukeLauncher) => text(dialog(element).querySelector('[part~="title"]'));
    const press = async (element: TasukeLauncher, root: ParentNode, part: string) => {
      root.querySelector<HTMLButtonElement>(`[part~="${part}"]`)?.click();
      await settle(element);
    };
    /** The form with a topic chosen, and so with the article offered, its list open. */
    const writing = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
      stubApi({
        'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }),
        'GET /v1/me/topics': respond.json({ items: [{ id: ids.a, name: 'Acceso', parentTopicId: null, depth: 1 }] }),
        'GET /v1/me/form': respond.json({ fields: [], topics: [], suggestsArticles: true }),
        'POST /v1/me/article-suggestions': respond.json({ items: [article] }),
        [`GET /v1/me/articles/${ids.b}`]: respond.json({ ...article, text: 'Abre tu perfil.' }),
        ...overrides,
      });
      const element = await mount<TasukeLauncher>('tasuke-launcher');
      await open(element);
      await fire(element, 'tasuke:new-ticket-requested', {});
      const form = view(element) as HTMLElement;
      const topic = shadow(form).querySelector<HTMLSelectElement>('#topic-1') as HTMLSelectElement;
      topic.value = ids.a;
      topic.dispatchEvent(new Event('change'));
      await settle(element);
      await press(element, shadow(form), 'articles-toggle');
      return { element, form };
    };

    it('keeps naming the request while an article is open over it, and its back button returns to what was being written', async () => {
      const { element, form } = await writing();
      await press(element, shadow(form), 'article-button');
      expect(shadow(form).querySelector('[part~="article"]')).not.toBeNull();
      expect(title(element)).toBe('Nueva consulta');
      await press(element, dialog(element), 'back');
      expect(shadow(form).querySelector('[part~="article"]')).toBeNull();
      expect(title(element)).toBe('Nueva consulta');
      expect(view(element)).toBe(form);
      expect(shadow(form).querySelector<HTMLSelectElement>('#topic-1')?.value).toBe(ids.a);
      await press(element, shadow(form), 'article-button');
      await press(element, shadow(form), 'article-resolved');
      expect(title(element)).toBe('Nueva consulta');
      await press(element, shadow(form), 'home');
      expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    });

    it('names the confirmation, with its way back, when an article was pressed while the request was being sent', async () => {
      let answer: (response: Response) => void = () => undefined;
      const slow = () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response;
      const { element, form } = await writing({ 'POST /v1/tickets': slow });
      const message = shadow(form).querySelector<HTMLTextAreaElement>('#message') as HTMLTextAreaElement;
      message.value = 'No encuentro mi clave';
      message.dispatchEvent(new Event('input'));
      await press(element, shadow(form), 'submit');
      await press(element, shadow(form), 'article-button');
      expect(title(element)).toBe('Nueva consulta');
      answer(respond.json({ id: ids.a, number: 'OBR-1050' }, 201));
      await settle(element);
      expect(title(element)).toBe('Consulta enviada');
      await press(element, dialog(element), 'back');
      expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    });

    it('goes back to the home, not to an article, when the page connects the launcher to another product under an open one', async () => {
      const { element, form } = await writing();
      await press(element, shadow(form), 'article-button');
      element.setAttribute('product-key', 'prod-2');
      await settle(element);
      expect(title(element)).toBe('Nueva consulta');
      await press(element, dialog(element), 'back');
      expect(view(element)?.tagName).toBe('TASUKE-MY-TICKETS');
    });
  });
});
