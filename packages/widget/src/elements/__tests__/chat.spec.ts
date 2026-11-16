import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import '../ticket-thread.js';
import type { TasukeLauncher } from '../launcher.js';
import type { TasukeTicketThread } from '../ticket-thread.js';
import { resetAppearances } from '../../api/appearance.js';
import { anAppearance, ids, mount, recordEvents, respond, settle, shadow, stubApi, text, ticketView } from './support.js';

// ADR-0107 point 16: `chat` changes only the messages and the reply; the attribute, then the product, then `case` decide (point 19).
const LOGO = 'https://desk.example.test/v1/widget/logos/p1/aaaa-light';
const DARK_LOGO = 'https://desk.example.test/v1/widget/logos/p1/bbbb-dark';

beforeAll(() => {
  process.env['TZ'] = 'UTC';
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-11T09:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  resetAppearances();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const root = (element: Element) => shadow(element);
const bubbles = (element: Element) => [...root(element).querySelectorAll('[part~="bubble"]')];
const composer = (element: Element) => ({
  box: root(element).querySelector<HTMLTextAreaElement>('[part~="composer"] textarea') as HTMLTextAreaElement,
  send: root(element).querySelector<HTMLButtonElement>('[part~="composer"] [part~="send"]') as HTMLButtonElement,
});
async function write(element: TasukeTicketThread, body: string): Promise<void> {
  const { box } = composer(element);
  box.value = body;
  box.dispatchEvent(new Event('input'));
  await element.updateComplete;
}
const withAppearance = (variant: 'case' | 'chat', extra: Parameters<typeof anAppearance>[0] = {}) => ({
  [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
  'GET /v1/widget/appearance': respond.json(anAppearance({ variant, ...extra })),
});

describe('the variant of the thread (ADR-0107 points 16 and 19)', () => {
  it('stays a case by default: message cards and «Responder», no bubbles and no composer', async () => {
    stubApi(withAppearance('case'));
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(root(element).querySelectorAll('[part~="letter"]')).toHaveLength(2);
    expect(bubbles(element)).toHaveLength(0);
    expect(root(element).querySelector('[part~="composer"]')).toBeNull();
    expect(root(element).querySelector('[part~="reply-button"]')).not.toBeNull();
  });

  it('variant="chat" on the element draws bubbles and an open composer in place of the cards and «Responder»', async () => {
    stubApi(withAppearance('case'));
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    expect(bubbles(element).map((bubble) => bubble.getAttribute('part'))).toEqual(['bubble bubble-customer', 'bubble bubble-support']);
    expect(root(element).querySelectorAll('[part~="letter"]')).toHaveLength(0);
    expect(root(element).querySelector('[part~="reply-button"]')).toBeNull();
    expect(composer(element).box).not.toBeNull();
    // What stays as in `case`: the case card with its number and status block.
    expect(text(root(element).querySelector('[part~="ticket-number"]'))).toBe('OBR-1042');
    expect(root(element).querySelector('[part~="case-status"]')).not.toBeNull();
  });

  it('follows a product whose variant is chat', async () => {
    stubApi(withAppearance('chat'));
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
    expect(bubbles(element)).toHaveLength(2);
    expect(composer(element).box).not.toBeNull();
  });

  it('lets an explicit variant="case" beat a chat product, and reads an unknown one as no attribute', async () => {
    stubApi(withAppearance('chat'));
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'case' });
    expect(bubbles(element)).toHaveLength(0);
    expect(root(element).querySelector('[part~="reply-button"]')).not.toBeNull();
    element.setAttribute('variant', 'bubbles');
    await settle(element);
    expect(bubbles(element)).toHaveLength(2); // the product decides again
  });

  it('the launcher passes variant to the thread', async () => {
    stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await mount<TasukeLauncher>('tasuke-launcher', { variant: 'chat' });
    root(element).querySelector<HTMLButtonElement>('[part~="launcher-button"]')?.click();
    await settle(element);
    expect(root(element).querySelector('tasuke-my-tickets')?.getAttribute('variant')).toBe('chat');
  });
});

describe('the chat messages (ADR-0107 point 16)', () => {
  const twoDays = ticketView({
    messages: [
      { id: ids.m1, author: 'CUSTOMER', body: 'Al subir el libro de obra se queda cargando.', createdAt: '2026-10-12T12:14:00.000Z' },
      { id: ids.m2, author: 'SUPPORT', body: '¿Qué versión tienes?', createdAt: '2026-10-13T11:02:00.000Z' },
      { id: ids.m3, author: 'SUPPORT', body: 'La ves en Perfil.', createdAt: '2026-10-13T11:03:00.000Z' },
    ],
  });

  it('says who wrote each bubble to assistive technology only, with a short time under it and a pill for each day', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(twoDays) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    const [first, second] = bubbles(element);
    expect(text(first?.querySelector('h4'))).toBe('Tú escribiste');
    expect(first?.querySelector('h4')?.classList.contains('visually-hidden')).toBe(true);
    expect(text(second?.querySelector('h4'))).toBe('Soporte respondió');
    expect(text(first?.querySelector('[part~="bubble-body"]'))).toBe('Al subir el libro de obra se queda cargando.');
    const time = first?.closest('[part~="bubble-row"]')?.querySelector('[part~="bubble-time"]'); // under the bubble, outside its colour
    expect(text(time)).toBe('12:14');
    expect(time?.getAttribute('datetime')).toBe('2026-10-12T12:14:00.000Z');
    expect([...root(element).querySelectorAll('[part~="day"]')].map(text)).toEqual(['12 oct', '13 oct']);
  });

  it('never names an agent, never shows a person nor presence', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(twoDays) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    const words = text(root(element).querySelector('[part~="letters"]'));
    expect(words).not.toMatch(/escribiendo|en línea|conectad/i);
    expect(root(element).querySelectorAll('[part~="letters"] img')).toHaveLength(0); // no avatar, and no mark beside the bubbles
  });

  it.each([
    ['on, without a logo', 'on', {}],
    ['on, with a named product logo', 'on', { ...anAppearance({ logo: { light: LOGO, dark: DARK_LOGO } }), productName: 'Obralia' }],
    ['off, without a logo', 'off', {}],
    ['off, with a named product logo', 'off', { ...anAppearance({ logo: { light: LOGO, dark: DARK_LOGO } }), productName: 'Obralia' }],
  ])('puts no mark beside the bubbles with brand %s: the mark lives in the header only', async (_, brand, appearance) => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(twoDays),
      ...('logo' in appearance ? { 'GET /v1/widget/appearance': respond.json(appearance) } : {}),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat', brand });
    const letters = root(element).querySelector('[part~="letters"]');
    expect(bubbles(element).filter((bubble) => bubble.matches('[part~="bubble-support"]'))).toHaveLength(2);
    expect(letters?.querySelectorAll('[part~="bubble-mark"], .mark-space, img, svg')).toHaveLength(0);
    for (const row of letters?.querySelectorAll('[part~="bubble-row"]') ?? []) expect([...row.children].map((child) => child.className)).toEqual(['bubble-stack']);
  });
});

describe('the chat composer (ADR-0107 point 16)', () => {
  it('is a labelled box of its own and a send button named «Enviar respuesta», with no attachment button', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    const { box, send } = composer(element);
    expect(text(root(element).querySelector(`label[for="${box.id}"]`))).toBe('Tu respuesta');
    expect(send.getAttribute('aria-label')).toBe('Enviar respuesta');
    expect(send.querySelector('svg')).not.toBeNull();
    expect(root(element).querySelector('input[type="file"]')).toBeNull();
    expect(root(element).querySelectorAll('[part~="composer"] button')).toHaveLength(1);
    expect(text(root(element).querySelector('[part~="composer"] .hint'))).toBe('Soporte la verá en esta consulta.');
  });

  it('sends, keeps the composer open with focus in its box, says it was sent and tells the host', async () => {
    const withReply = ticketView({ messages: [...ticketView().messages, { id: ids.m3, author: 'CUSTOMER', body: 'Tengo la 4.12.0', createdAt: '2026-10-13T12:00:00.000Z' }] });
    const api = stubApi({
      [`GET /v1/tickets/${ids.a}`]: [respond.json(ticketView()), respond.json(withReply)],
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.a }, 201),
    });
    const events = recordEvents('tasuke:reply-sent', 'tasuke:reply-opened');
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    await write(element, '  Tengo la 4.12.0  ');
    composer(element).send.click();
    await settle(element);
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Tengo la 4.12.0' });
    expect(bubbles(element)).toHaveLength(3);
    expect(composer(element).box.value).toBe('');
    expect(root(element).activeElement).toBe(composer(element).box);
    expect(text(root(element).querySelector('[part~="notice"]'))).toBe('Enviamos tu respuesta.');
    expect(events).toEqual([{ type: 'tasuke:reply-sent', detail: { ticketId: ids.a, followUp: false } }]);
  });

  it('names the button «Enviando…» while it sends, and sends once', async () => {
    let release: (value: Response) => void = () => undefined;
    const api = stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response,
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    await write(element, 'Hola');
    composer(element).send.click();
    await settle(element);
    expect(composer(element).send.getAttribute('aria-label')).toBe('Enviando…');
    expect(composer(element).send.getAttribute('aria-disabled')).toBe('true');
    composer(element).send.click();
    await settle(element);
    expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    release(respond.json({ id: ids.m3, ticketId: ids.a }, 201));
    await settle(element);
    expect(composer(element).send.getAttribute('aria-label')).toBe('Enviar respuesta');
  });

  it('asks for a text before sending an empty reply, and keeps the text of a refused one', async () => {
    const api = stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.problem(409, 'CONVERSATION_CLOSED'),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    await write(element, '   ');
    composer(element).send.click();
    await settle(element);
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
    expect(composer(element).box.getAttribute('aria-invalid')).toBe('true');
    expect(text(root(element).querySelector('[part~="composer"] .field-error'))).toBe('Escribe tu respuesta antes de enviarla.');
    await write(element, 'Hola?');
    composer(element).send.click();
    await settle(element);
    expect(composer(element).box.value).toBe('Hola?');
    expect(text(root(element).querySelector('[part~="composer"] [role="alert"]'))).toContain('Esta conversación ya no recibe mensajes');
  });

  // ADR-0095 section 7: a request moved to another product refuses the reply with a fixed text of its own.
  it('keeps the text of a reply to a request moved to another product and says it moved to another support team', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.problem(409, 'CONVERSATION_CLOSED', { reason: 'MOVED' }),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    await write(element, 'Hola?');
    composer(element).send.click();
    await settle(element);
    expect(composer(element).box.value).toBe('Hola?');
    expect(text(root(element).querySelector('[part~="composer"] [role="alert"]'))).toBe(
      'Esta consulta pasó a otro equipo de soporte y ya no recibe mensajes. Tu texto sigue aquí: envíalo desde el producto que corresponde.',
    );
  });

  it('says on a closed request that writing opens a follow-up, and follows the reply there (ADR-0035)', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'CLOSED' })),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.b }, 201),
      [`GET /v1/tickets/${ids.b}`]: respond.json(ticketView({ id: ids.b, number: 'OBR-1050', messages: [{ id: ids.m3, author: 'CUSTOMER', body: 'Sigue igual', createdAt: '2026-10-20T10:00:00.000Z' }] })),
    });
    const events = recordEvents('tasuke:reply-sent');
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    expect(text(root(element).querySelector('[part~="composer"] .hint'))).toBe('Abriremos una consulta de seguimiento con lo que escribas.');
    await write(element, 'Sigue igual');
    composer(element).send.click();
    await settle(element);
    expect(element.getAttribute('ticket-id')).toBe(ids.b);
    expect(text(root(element).querySelector('[part~="notice"]'))).toBe('Esa consulta estaba cerrada, así que tu respuesta abrió la consulta OBR-1050. Seguimos aquí.');
    expect(events).toEqual([{ type: 'tasuke:reply-sent', detail: { ticketId: ids.b, followUp: true } }]);
  });

  it('shows the bubble just sent when the reply opens a follow-up, whatever the follow-up waits for', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'CLOSED' })),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.b }, 201),
      [`GET /v1/tickets/${ids.b}`]: respond.json(
        ticketView({ id: ids.b, number: 'OBR-1050', statusCategory: 'NEW', messages: [{ id: ids.m3, author: 'CUSTOMER', body: 'Sigue igual', createdAt: '2026-10-20T10:00:00.000Z' }] }),
      ),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    await write(element, 'Sigue igual');
    const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    composer(element).send.click();
    await settle(element);
    expect(element.getAttribute('ticket-id')).toBe(ids.b);
    const rows = [...root(element).querySelectorAll('[part~="bubble-row"]')];
    expect(rows).toHaveLength(1);
    expect(reveal.mock.contexts.at(-1)).toBe(rows.at(-1));
    expect(reveal.mock.calls.at(-1)).toEqual([{ block: 'start' }]);
  });

  it('reveals the follow-up and says so only once: opening it again later neither scrolls nor repeats the notice', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'CLOSED' })),
      [`POST /v1/tickets/${ids.a}/messages`]: respond.json({ id: ids.m3, ticketId: ids.b }, 201),
      [`GET /v1/tickets/${ids.b}`]: respond.json(
        ticketView({ id: ids.b, number: 'OBR-1050', statusCategory: 'NEW', messages: [{ id: ids.m3, author: 'CUSTOMER', body: 'Sigue igual', createdAt: '2026-10-20T10:00:00.000Z' }] }),
      ),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    await write(element, 'Sigue igual');
    const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    composer(element).send.click();
    await settle(element);
    expect(reveal).toHaveBeenCalled();
    expect(text(root(element).querySelector('[part~="notice"]'))).toContain('OBR-1050');
    element.setAttribute('ticket-id', ids.a);
    await settle(element);
    reveal.mockClear();
    element.setAttribute('ticket-id', ids.b);
    await settle(element);
    expect(reveal).not.toHaveBeenCalled();
    expect(text(root(element).querySelector('[part~="notice"]'))).toBe('');
  });

  it('keeps the draft when the thread switches to case and back', async () => {
    stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    await write(element, 'A medio escribir');
    element.setAttribute('variant', 'case');
    await settle(element);
    element.setAttribute('variant', 'chat');
    await settle(element);
    expect(composer(element).box.value).toBe('A medio escribir');
  });
});
