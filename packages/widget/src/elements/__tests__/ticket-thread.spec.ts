import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import '../ticket-thread.js';
import type { TasukeTicketThread } from '../ticket-thread.js';
import { ids, mount, recordEvents, respond, settle, shadow, stubApi, text, ticketView } from './support.js';

beforeAll(() => {
  process.env['TZ'] = 'UTC';
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const reply = (element: TasukeTicketThread) => ({
  box: shadow(element).querySelector<HTMLTextAreaElement>('textarea') as HTMLTextAreaElement,
  send: shadow(element).querySelector<HTMLButtonElement>('[part~="send"]') as HTMLButtonElement,
});
async function write(element: TasukeTicketThread, body: string): Promise<void> {
  const { box } = reply(element);
  box.value = body;
  box.dispatchEvent(new Event('input'));
  await element.updateComplete;
}

describe('<tasuke-ticket-thread>', () => {
  it('shows the request as letters from «Tú» and «Soporte», each with a quiet date and time', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(text(shadow(element).querySelector('[part~="ticket-number"]'))).toBe('OBR-1042');
    expect(text(shadow(element).querySelector('[part~="header"]'))).toContain('Abierta el 12 oct 2026');
    const letters = [...shadow(element).querySelectorAll('[part~="letter"]')];
    expect(letters.map((letter) => text(letter.querySelector('h3')))).toEqual(['Tú', 'Soporte']);
    expect(letters.map((letter) => letter.getAttribute('part'))).toEqual(['letter letter-customer', 'letter letter-support']);
    expect(text(letters[1]?.querySelector('time'))).toBe('13 oct 2026, 11:02');
    expect(letters[1]?.querySelector('time')?.getAttribute('datetime')).toBe('2026-10-13T11:02:00.000Z');
    expect(letters[1]?.querySelector('[part~="letter-body"]')?.textContent).toBe('¿Qué versión tienes?\nLa ves en Perfil.');
  });

  it('opens a request that waits for the customer on its last letter, without taking focus', async () => {
    const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'WAITING_CUSTOMER' })) });
    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    const letters = [...shadow(element).querySelectorAll('[part~="letter"]')];
    expect(reveal.mock.contexts).toEqual([letters.at(-1)]);
    expect(reveal.mock.calls).toEqual([[{ block: 'start' }]]);
    expect(document.activeElement).toBe(outside);
  });

  it('leaves a request that does not wait for the customer at its start', async () => {
    const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'OPEN' })) });
    await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(reveal).not.toHaveBeenCalled();
  });

  it('starts the reply box at two lines', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(reply(element).box.getAttribute('rows')).toBe('2');
  });

  it('writes message bodies as text, never as markup', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ messages: [{ id: ids.m1, author: 'SUPPORT', body: '<img src=x onerror=alert(1)>', createdAt: '2026-10-12T12:14:00.000Z' }] })),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(shadow(element).querySelector('[part~="letter"] img')).toBeNull();
    expect(text(shadow(element).querySelector('[part~="letter-body"]'))).toBe('<img src=x onerror=alert(1)>');
  });

  it('sends a reply, shows it in place and tells the host', async () => {
    const withReply = ticketView({ messages: [...ticketView().messages, { id: ids.m3, author: 'CUSTOMER', body: 'Tengo la 4.12.0', createdAt: '2026-10-13T12:00:00.000Z' }] });
    const api = stubApi({
      [`GET /v1/tickets/${ids.a}`]: [respond.json(ticketView()), respond.json(withReply)],
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.a }, 201),
    });
    const events = recordEvents('tasuke:reply-sent');
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, '  Tengo la 4.12.0  ');
    reply(element).send.click();
    await settle(element);
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Tengo la 4.12.0' });
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(3);
    expect(reply(element).box.value).toBe('');
    expect(text(shadow(element).querySelector('[part~="reply"] [role="status"]'))).toBe('Enviamos tu respuesta.');
    expect(events).toEqual([{ type: 'tasuke:reply-sent', detail: { ticketId: ids.a, followUp: false } }]);
  });

  it('asks for a text before sending an empty reply, and sends nothing', async () => {
    const api = stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, '   ');
    reply(element).send.click();
    await settle(element);
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
    expect(reply(element).box.getAttribute('aria-invalid')).toBe('true');
    expect(text(shadow(element).querySelector('[part~="reply"] .field-error'))).toBe('Escribe tu respuesta antes de enviarla.');
  });

  it('follows the reply to the follow-up the API opened when the request was closed (ADR-0035)', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.b }, 201),
      [`GET /v1/tickets/${ids.b}`]: respond.json(ticketView({ id: ids.b, number: 'OBR-1050', messages: [{ id: ids.m3, author: 'CUSTOMER', body: 'Sigue igual', createdAt: '2026-10-20T10:00:00.000Z' }] })),
    });
    const events = recordEvents('tasuke:reply-sent');
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Sigue igual');
    reply(element).send.click();
    await settle(element);
    expect(element.getAttribute('ticket-id')).toBe(ids.b);
    expect(text(shadow(element).querySelector('[part~="ticket-number"]'))).toBe('OBR-1050');
    expect(text(shadow(element).querySelector('[part~="notice"]'))).toBe('Esa consulta estaba cerrada, así que tu respuesta abrió la consulta OBR-1050. Seguimos aquí.');
    expect(events).toEqual([{ type: 'tasuke:reply-sent', detail: { ticketId: ids.b, followUp: true } }]);
  });

  it('keeps the text when the conversation no longer takes messages, and says what to do', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.problem(409, 'CONVERSATION_CLOSED'),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Hola?');
    reply(element).send.click();
    await settle(element);
    expect(reply(element).box.value).toBe('Hola?');
    expect(text(shadow(element).querySelector('[part~="reply"] [role="alert"]'))).toContain('Esta conversación ya no recibe mensajes');
  });

  it('shows Tasu searching for a request it cannot find', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND') });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(text(shadow(element).querySelector('[role="alert"]'))).toContain('No encontramos esta consulta');
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
    expect(shadow(element).querySelector('textarea')).toBeNull();
  });

  it('opens another request when its ticket-id changes', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`GET /v1/tickets/${ids.b}`]: respond.json(ticketView({ id: ids.b, number: 'OBR-7' })),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    element.setAttribute('ticket-id', ids.b);
    await settle(element);
    expect(text(shadow(element).querySelector('[part~="ticket-number"]'))).toBe('OBR-7');
  });

  it('labels the reply box and its letters in English with lang="en"', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, lang: 'en' });
    expect([...shadow(element).querySelectorAll('[part~="letter"] h3')].map(text)).toEqual(['You', 'Support']);
    expect(text(shadow(element).querySelector('label'))).toBe('Your reply');
    expect(text(reply(element).send)).toBe('Send reply');
  });

  it('goes back to an empty, idle state when its ticket-id is removed or emptied', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    for (const clear of [() => element.removeAttribute('ticket-id'), () => element.setAttribute('ticket-id', '  ')]) {
      element.setAttribute('ticket-id', ids.a);
      await settle(element);
      expect(shadow(element).querySelector('textarea')).not.toBeNull();
      clear();
      await settle(element);
      expect(shadow(element).querySelector('textarea')).toBeNull();
      expect(shadow(element).querySelector('[part~="letter"]')).toBeNull();
      expect(shadow(element).querySelector('[role="status"]')).toBeNull();
    }
  });

  it('ignores an answer for a ticket-id that was cleared while it loaded', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({ [`GET /v1/tickets/${ids.a}`]: () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    element.removeAttribute('ticket-id');
    await settle(element);
    release(respond.json(ticketView()));
    await settle(element);
    expect(shadow(element).querySelector('[part~="letter"]')).toBeNull();
  });

  it('forgets a follow-up whose load failed, so another request never claims to be it', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.b }, 201),
      [`GET /v1/tickets/${ids.b}`]: respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'),
      [`GET /v1/tickets/${ids.c}`]: respond.json(ticketView({ id: ids.c, number: 'OBR-7' })),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Sigue igual');
    reply(element).send.click();
    await settle(element);
    expect(shadow(element).querySelector('[role="alert"]')).not.toBeNull();
    element.setAttribute('ticket-id', ids.c);
    await settle(element);
    expect(text(shadow(element).querySelector('[part~="ticket-number"]'))).toBe('OBR-7');
    expect(text(shadow(element).querySelector('[part~="notice"]'))).toBe('');
  });

  it('forgets a follow-up when the host opens another request before it loads', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.b }, 201),
      [`GET /v1/tickets/${ids.b}`]: () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response,
      [`GET /v1/tickets/${ids.c}`]: respond.json(ticketView({ id: ids.c, number: 'OBR-7' })),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Sigue igual');
    reply(element).send.click();
    await settle(element);
    element.setAttribute('ticket-id', ids.c);
    await settle(element);
    release(respond.json(ticketView({ id: ids.b, number: 'OBR-1050' })));
    await settle(element);
    expect(text(shadow(element).querySelector('[part~="ticket-number"]'))).toBe('OBR-7');
    expect(text(shadow(element).querySelector('[part~="notice"]'))).toBe('');
  });

  it('offers to try again after a failure that may pass', async () => {
    const api = stubApi({ [`GET /v1/tickets/${ids.a}`]: [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), respond.json(ticketView())] });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    const alert = shadow(element).querySelector('[role="alert"]');
    expect(text(alert)).toContain('No pudimos confirmar tu sesión en este momento');
    alert?.querySelector('button')?.click();
    await settle(element);
    expect(api.calls).toHaveLength(2);
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(2);
  });

  it('says it is not configured when the host gave no connection', async () => {
    const element = document.createElement('tasuke-ticket-thread');
    element.setAttribute('ticket-id', ids.a);
    document.body.append(element);
    await settle(element);
    expect(text(shadow(element).querySelector('[role="alert"]'))).toContain('no está configurado');
  });

  // ADR-0043: the header names the request by the customer's subject and says the label of its status category.
  it('heads the request with its number and status label, and its subject as the title', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ subject: 'No puedo subir el libro de obra', statusCategory: 'WAITING_CUSTOMER' })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    const header = shadow(element).querySelector('[part~="header"]');
    expect(text(header?.querySelector('h2'))).toBe('No puedo subir el libro de obra');
    expect(text(header?.querySelector('[part~="ticket-number"]'))).toBe('OBR-1042');
    expect(text(header?.querySelector('[part~="status"]'))).toBe('Esperamos tu respuesta');
    expect(header?.querySelector('[part~="seal"]')).toBeNull();
  });

  // The one stamp of the system: the hanko seal, in the header of a SOLVED request only, and only with the brand layer on.
  it('stamps the solved seal in the header of a solved request, and drops it with brand="off"', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'SOLVED' })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    const seal = shadow(element).querySelector('[part~="header"] [part~="seal"]');
    expect(text(seal)).toBe('済');
    expect(seal?.getAttribute('aria-hidden')).toBe('true'); // the label beside it says «Resuelto» in words
    expect(text(shadow(element).querySelector('[part~="status"]'))).toBe('Resuelto');
    element.setAttribute('brand', 'off');
    await settle(element);
    expect(shadow(element).querySelector('[part~="seal"]')).toBeNull();
    expect(text(shadow(element).querySelector('[part~="status"]'))).toBe('Resuelto');
  });
});
