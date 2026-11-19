import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../ticket-thread.js';
import type { TasukeTicketThread } from '../ticket-thread.js';
import { ids, mount, recordEvents, respond, settle, shadow, stubApi, stubXhr, text, ticketView } from './support.js';

beforeAll(() => {
  process.env['TZ'] = 'UTC';
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); // «abierta el 12 oct»: the year shows only when it is not the current one
  vi.setSystemTime(new Date('2026-11-11T09:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const reply = (element: TasukeTicketThread) => ({
  box: shadow(element).querySelector<HTMLTextAreaElement>('textarea') as HTMLTextAreaElement,
  send: shadow(element).querySelector<HTMLButtonElement>('[part~="send"]') as HTMLButtonElement,
});
const replyButton = (element: TasukeTicketThread) => shadow(element).querySelector<HTMLButtonElement>('[part~="reply-button"]');
/** «Responder»: the reply view of ADR-0107 point 5. */
async function openReply(element: TasukeTicketThread): Promise<void> {
  replyButton(element)?.click();
  await settle(element);
}
async function write(element: TasukeTicketThread, body: string): Promise<void> {
  if (shadow(element).querySelector('textarea') === null) await openReply(element);
  const { box } = reply(element);
  box.value = body;
  box.dispatchEvent(new Event('input'));
  await element.updateComplete;
}

describe('<tasuke-ticket-thread>', () => {
  // ADR-0107 point 4: full-width cards headed «Tú escribiste» or «Soporte respondió», the full date on the right; no bubbles, no avatars.
  it('shows the history as message cards from «Tú escribiste» and «Soporte respondió», each with its full date', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(text(shadow(element).querySelector('[part~="ticket-number"]'))).toBe('OBR-1042');
    expect(text(shadow(element).querySelector('[part~="case-meta"]'))).toBe('Consulta OBR-1042 · abierta el 12 oct');
    const history = shadow(element).querySelector('[part~="letters"]');
    expect(text(history?.querySelector('h3'))).toBe('Historial de la consulta');
    expect(history?.getAttribute('aria-labelledby')).toBe(history?.querySelector('h3')?.id);
    const letters = [...shadow(element).querySelectorAll('[part~="letter"]')];
    expect(letters.map((letter) => text(letter.querySelector('h4')))).toEqual(['Tú escribiste', 'Soporte respondió']);
    expect(letters.map((letter) => letter.classList.contains('raised'))).toEqual([false, true]); // the customer's outlined on the ground, Support's raised
    expect(shadow(element).querySelector('[part~="letter"] img')).toBeNull(); // no avatar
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

  // ADR-0107 point 5: no reply box always open; «Responder» at the foot opens a view of its own.
  it('ends the request with «Responder» and where the answer will be, and no reply box', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(shadow(element).querySelector('textarea')).toBeNull();
    const foot = shadow(element).querySelector('[part~="thread-foot"]');
    expect(foot?.querySelector('[part~="reply-button"]')?.className).toBe('action wide');
    expect(text(foot?.querySelector('[part~="reply-button"]'))).toBe('Responder');
    expect(text(foot?.querySelector('.hint'))).toBe('Puedes cerrar esta ventana; la respuesta quedará aquí.');
  });

  it('opens the reply view with Support\'s last question as context, a labelled box and two actions', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const events = recordEvents('tasuke:reply-opened', 'tasuke:reply-closed');
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await openReply(element);
    const view = shadow(element).querySelector('[part~="reply"]');
    expect(text(view?.querySelector('h2'))).toBe('Responder');
    expect(text(view?.querySelector('[part~="reply-context"]'))).toBe('OBR-1042 · No puedo subir el libro de obra');
    const quote = view?.querySelector('[part~="reply-quote"]');
    expect(text(quote?.querySelector('[part~="reply-quote-head"]'))).toBe('Soporte preguntó · 13 oct 2026, 11:02');
    expect(quote?.querySelector('blockquote')?.textContent).toBe('¿Qué versión tienes?\nLa ves en Perfil.');
    expect(text(view?.querySelector('label'))).toBe('Tu respuesta');
    expect(reply(element).box.getAttribute('aria-describedby')).toContain('reply-hint');
    expect(text(shadow(element).getElementById('reply-hint'))).toBe('Soporte la verá en esta consulta.');
    const said = (button: Element) => text(button.querySelector('span span:not([aria-hidden])') ?? button); // the send button holds both of its words
    expect([...(view?.querySelectorAll('[part~="reply-actions"] button') ?? [])].map((button) => [said(button), button.className])).toEqual([
      ['Cancelar', 'secondary'],
      ['Enviar respuesta', 'action'],
    ]);
    expect(shadow(element).activeElement).toBe(reply(element).box);
    expect(shadow(element).querySelector('[part~="thread-foot"]')?.closest('[hidden]')).not.toBeNull(); // the request waits behind the view
    expect(events).toEqual([{ type: 'tasuke:reply-opened', detail: { ticketId: ids.a } }]);
  });

  it('cancels back to the request, keeping the draft, and returns focus to «Responder»', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const events = recordEvents('tasuke:reply-closed');
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Tengo la');
    shadow(element).querySelector<HTMLButtonElement>('[part~="cancel"]')?.click();
    await settle(element);
    expect(shadow(element).querySelector('textarea')).toBeNull();
    expect(shadow(element).activeElement).toBe(replyButton(element));
    expect(events).toEqual([{ type: 'tasuke:reply-closed', detail: { ticketId: ids.a } }]);
    await openReply(element);
    expect(reply(element).box.value).toBe('Tengo la');
  });

  it('keeps the send button as wide while it sends as before', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response,
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Hola');
    reply(element).send.click();
    await settle(element);
    const labels = () => [...reply(element).send.querySelectorAll('span span')].map((label) => [text(label), label.getAttribute('aria-hidden')]);
    // Both words take the same cell, so the button never changes width; only the one that applies is heard.
    expect(labels()).toEqual([
      ['Enviar respuesta', 'true'],
      ['Enviando…', null],
    ]);
    expect(reply(element).send.getAttribute('aria-disabled')).toBe('true');
    release(respond.json({ id: ids.m3, ticketId: ids.a }, 201));
    await settle(element);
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
    // Back on the request: the notice beside «Responder», which has focus and is described by it.
    expect(shadow(element).querySelector('textarea')).toBeNull();
    const notice = shadow(element).querySelector('[part~="notice"]');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(text(notice)).toBe('Enviamos tu respuesta.');
    expect(shadow(element).activeElement).toBe(replyButton(element));
    expect(replyButton(element)?.getAttribute('aria-describedby')).toBe(notice?.id);
    await openReply(element);
    expect(reply(element).box.value).toBe('');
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

  // ADR-0095 section 7: the fixed text never names the new request or its product.
  it('keeps the text and says the request moved to another support team when it was moved to another product', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.problem(409, 'CONVERSATION_CLOSED', { reason: 'MOVED' }),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Hola?');
    reply(element).send.click();
    await settle(element);
    expect(reply(element).box.value).toBe('Hola?');
    expect(text(shadow(element).querySelector('[part~="reply"] [role="alert"]'))).toBe(
      'Esta consulta pasó a otro equipo de soporte y ya no recibe mensajes. Tu texto sigue aquí: envíalo desde el producto que corresponde.',
    );
  });

  it('shows Tasu searching for a request it cannot find', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.problem(404, 'TICKET_NOT_FOUND') });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(text(shadow(element).querySelector('[role="alert"]'))).toContain('No encontramos esta consulta');
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
    expect(replyButton(element)).toBeNull();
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
    expect([...shadow(element).querySelectorAll('[part~="letter"] h4')].map(text)).toEqual(['You wrote', 'Support replied']);
    expect(text(replyButton(element))).toBe('Reply');
    await openReply(element);
    expect(text(shadow(element).querySelector('label'))).toBe('Your reply');
    expect(text(reply(element).send.querySelector('span span:not([aria-hidden])'))).toBe('Send reply'); // the word heard; the other keeps the width
  });

  it('goes back to an empty, idle state when its ticket-id is removed or emptied', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    for (const clear of [() => element.removeAttribute('ticket-id'), () => element.setAttribute('ticket-id', '  ')]) {
      element.setAttribute('ticket-id', ids.a);
      await settle(element);
      expect(replyButton(element)).not.toBeNull();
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

  // ADR-0107 point 3: the case card's status block says what happens and what is expected; only «Esperamos tu respuesta» sits on the accent's tint, with a clock.
  it('says in the status block what is happening, on the tint only when Support waits for the customer', async () => {
    const lines: Array<[string, string]> = [
      ['WAITING_CUSTOMER', 'Soporte te pidió un dato para seguir con tu consulta.'],
      ['NEW', 'Soporte la revisará y te responderá aquí.'],
      ['OPEN', 'Soporte está trabajando en tu consulta.'],
      ['ON_HOLD', 'Tu consulta está en pausa; te contaremos aquí cuando siga.'],
    ];
    for (const [category, line] of lines) {
      stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: category as never })) });
      const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
      const block = shadow(element).querySelector('[part~="header"] [part~="case-status"]');
      expect(block?.getAttribute('data-category'), category).toBe(category);
      expect(text(block?.querySelector('[part~="case-status-text"]')), category).toBe(line);
      expect(block?.querySelector('svg.clock') !== null, category).toBe(category === 'WAITING_CUSTOMER');
      element.remove();
      vi.unstubAllGlobals();
    }
  });

  // The one stamp of the system: the hanko seal, in the case card of a SOLVED request only, and only with the brand layer on.
  it('stamps the solved seal in the case card of a solved request, and drops it with brand="off"', async () => {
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

  // ADR-0107 point 15: the status block of a solved request says when it was solved; an older API sends no date, and the block says «Resuelto» alone.
  it('says «Resuelta el …» in the status block of a solved request, and only the label when the API sends no usable date', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'SOLVED', solvedAt: '2026-10-24T15:00:00.000Z' })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    const solvedOn = shadow(element).querySelector('[part~="case-status"] [part~="solved-on"]');
    expect(text(solvedOn)).toBe('Resuelta el 24 oct');
    expect(solvedOn?.getAttribute('datetime')).toBe('2026-10-24T15:00:00.000Z');
    expect(text(shadow(element).querySelector('[part~="case-status"] [part~="status"]'))).toBe('Resuelto');
    element.remove();

    for (const view of [ticketView({ statusCategory: 'SOLVED' }), { ...ticketView({ statusCategory: 'SOLVED' }), solvedAt: 'not a date' }, ticketView({ statusCategory: 'OPEN', solvedAt: '2026-10-24T15:00:00.000Z' })]) {
      stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(view) });
      const other = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
      expect(shadow(other).querySelector('[part~="solved-on"]'), JSON.stringify(view.solvedAt)).toBeNull();
      expect(text(shadow(other).querySelector('[part~="case-status"] [part~="status"]'))).toBe(view.statusCategory === 'SOLVED' ? 'Resuelto' : 'En curso');
      other.remove();
    }
  });

  it('says «Solved on …» with lang="en"', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'SOLVED', solvedAt: '2026-10-24T15:00:00.000Z' })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, lang: 'en' });
    expect(text(shadow(element).querySelector('[part~="solved-on"]'))).toBe('Solved on Oct 24');
  });

  // ADR-0107 point 14 and ADR-0035: a solved request is taken up again by writing in it.
  it('offers «Volver a escribir sobre esto» on a solved request, and says how to take it up again', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'SOLVED' })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(text(shadow(element).querySelector('[part~="case-status-text"]'))).toBe('Si vuelve a pasar, respóndenos aquí y la retomamos.');
    expect(text(replyButton(element))).toBe('Volver a escribir sobre esto');
    expect(text(shadow(element).querySelector('[part~="thread-foot"] .hint'))).toBe('Puedes cerrar esta ventana; la respuesta quedará aquí.');
    await openReply(element);
    expect(text(shadow(element).getElementById('reply-hint'))).toBe('Soporte la verá en esta consulta.');
  });

  // ADR-0035 §2: writing in a closed request opens a follow-up, and the customer is told before sending.
  it('says before writing in a closed request that a follow-up will be opened', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'CLOSED' })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(text(shadow(element).querySelector('[part~="case-status-text"]'))).toBe('Esta consulta está cerrada. Si nos escribes, abriremos una de seguimiento.');
    expect(text(replyButton(element))).toBe('Volver a escribir sobre esto');
    expect(text(shadow(element).querySelector('[part~="thread-foot"] .hint'))).toBe('Abriremos una consulta de seguimiento con lo que escribas.');
    await openReply(element);
    expect(text(shadow(element).getElementById('reply-hint'))).toBe('Abriremos una consulta de seguimiento con lo que escribas.');
  });

  it('quotes no question when Support has not written yet', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'NEW', messages: [ticketView().messages[0] as never] })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await openReply(element);
    expect(shadow(element).querySelector('[part~="reply-quote"]')).toBeNull();
    expect(reply(element).box).not.toBeNull();
  });
});

describe('<tasuke-ticket-thread> files of a reply (ADR-0111 §6)', () => {
  const FILE = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01';
  const png = new File([new Uint8Array(512)], 'captura.png', { type: 'image/png' });
  async function choose(element: TasukeTicketThread, ...files: File[]): Promise<void> {
    const input = shadow(element).querySelector<HTMLInputElement>('[part~="reply"] input[type="file"]');
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input?.dispatchEvent(new Event('change'));
    await settle(element);
  }

  it('offers the picker in the reply view, and sends a reply with files only', async () => {
    stubXhr();
    const api = stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      'POST /v1/me/attachments': respond.json({ id: FILE, filename: 'captura.png', contentType: 'image/png', size: 512, scanStatus: 'NOT_SCANNED', expiredAt: null }, 201),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.a }, 201),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await openReply(element);
    expect(text(shadow(element).querySelector('[part~="reply"] [part~="attach"]'))).toBe('Adjuntar archivos');
    await choose(element, png);
    expect(text(shadow(element).querySelector('[part~="attachment-status"]'))).toBe('Listo');
    reply(element).send.click();
    await settle(element);
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([
      { method: 'POST', path: '/v1/me/attachments', body: { file: 'captura.png' } },
      { method: 'POST', path: `/v1/tickets/${ids.a}/messages`, body: { body: '', attachmentIds: [FILE] } },
    ]);
    await openReply(element);
    expect(shadow(element).querySelectorAll('[part~="attachment"]')).toHaveLength(0); // sent: the next reply starts without files
  });

  it('locks the picker while the reply is on its way', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response,
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Hola');
    reply(element).send.click();
    await settle(element);
    expect(shadow(element).querySelector('[part~="reply"] [part~="attach"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(shadow(element).querySelector<HTMLInputElement>('[part~="reply"] input[type="file"]')?.disabled).toBe(true);
    release(respond.json({ id: ids.m3, ticketId: ids.a }, 201));
    await settle(element);
  });

  it('keeps «Enviar respuesta» disabled while a file uploads, and sends nothing', async () => {
    const xhr = stubXhr({ hold: true });
    const api = stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Va la captura');
    await choose(element, png);
    expect(xhr.pending).toHaveLength(1);
    expect(reply(element).send.getAttribute('aria-disabled')).toBe('true');
    reply(element).send.click();
    await settle(element);
    expect(api.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/messages'))).toEqual([]);
    expect(text(shadow(element).querySelector('[part~="reply"] [role="alert"]'))).toBe('Espera a que terminen de subir los archivos, o quita los que no se adjuntaron.');
  });
});


// A reply from Support that arrives while the conversation is open shows up without a reload: it is read again every 10 s while the page is visible.
describe('<tasuke-ticket-thread> kept up to date', () => {
  const setVisibility = (state: 'visible' | 'hidden'): void => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const path = `/v1/tickets/${ids.a}`;
  const answered = ticketView({
    statusCategory: 'OPEN',
    messages: [...ticketView().messages, { id: ids.m3, author: 'SUPPORT', body: 'Ya quedó corregido.', createdAt: '2026-11-11T09:00:05.000Z' }],
  });
  const reads = (api: ReturnType<typeof stubApi>): number => api.calls.filter((call) => call.method === 'GET' && call.path === path).length;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); // `settle` waits on real timeouts
    vi.setSystemTime(new Date('2026-11-11T09:00:00.000Z'));
  });
  afterEach(() => setVisibility('visible'));

  it('reads the conversation again every 10 s and shows a new reply, keeping the reply being written and the scroll', async () => {
    const api = stubApi({ [`GET ${path}`]: [respond.json(ticketView({ statusCategory: 'OPEN' })), respond.json(answered)] });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Sigo escribiendo');
    const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    expect(reads(api)).toBe(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(reads(api)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle(element);
    expect(reads(api)).toBe(2);
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(3);
    expect(reply(element).box.value).toBe('Sigo escribiendo');
    expect(reveal).not.toHaveBeenCalled();
  });

  it('reads nothing while the page is hidden, and catches up at once when it is shown again', async () => {
    const api = stubApi({ [`GET ${path}`]: [respond.json(ticketView({ statusCategory: 'OPEN' })), respond.json(answered)] });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads(api)).toBe(1);
    setVisibility('visible');
    await settle(element);
    expect(reads(api)).toBe(2);
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(3);
  });

  it('keeps the conversation on screen when a re-read fails, and tries again on the next tick', async () => {
    const api = stubApi({ [`GET ${path}`]: [respond.json(ticketView({ statusCategory: 'OPEN' })), respond.problem(503, 'SERVICE_UNAVAILABLE'), respond.json(answered)] });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await vi.advanceTimersByTimeAsync(10_000);
    await settle(element);
    expect(reads(api)).toBe(2);
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(2);
    expect(shadow(element).querySelector('[role="alert"]')).toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    await settle(element);
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(3);
  });

  it('keeps the reply just sent when a re-read asked before the send answers after it', async () => {
    let release: (response: Response) => void = () => undefined;
    const sent = ticketView({
      statusCategory: 'OPEN',
      messages: [...ticketView().messages, { id: ids.m3, author: 'CUSTOMER', body: 'Tengo la 4.12.0', createdAt: '2026-11-11T09:00:12.000Z' }],
    });
    const api = stubApi({
      [`GET ${path}`]: [respond.json(ticketView({ statusCategory: 'OPEN' })), () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response, respond.json(sent)],
      [`POST ${path}/messages`]: respond.json({ id: ids.m3, ticketId: ids.a }, 201),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    await write(element, 'Tengo la 4.12.0');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reads(api)).toBe(2); // the re-read is on its way
    reply(element).send.click();
    await settle(element);
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(3);
    release(respond.json(ticketView({ statusCategory: 'OPEN' }))); // the copy read before the send
    await settle(element);
    expect(shadow(element).querySelectorAll('[part~="letter"]')).toHaveLength(3);
  });

  it('stops reading once it leaves the page or no request is named', async () => {
    const api = stubApi({ [`GET ${path}`]: respond.json(ticketView({ statusCategory: 'OPEN' })) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    element.removeAttribute('ticket-id');
    await settle(element);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reads(api)).toBe(1);
    element.setAttribute('ticket-id', ids.a);
    await settle(element);
    expect(reads(api)).toBe(2);
    element.remove();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reads(api)).toBe(2);
  });
});
