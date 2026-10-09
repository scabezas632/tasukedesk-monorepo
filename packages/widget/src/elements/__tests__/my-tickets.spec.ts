import { afterEach, describe, expect, it, vi } from 'vitest';
import '../my-tickets.js';
import type { TasukeMyTickets } from '../my-tickets.js';
import { ids, listItem, mount, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const page = (items: ReturnType<typeof listItem>[], nextCursor: string | null = null) => respond.json({ items, nextCursor });

describe('<tasuke-my-tickets>', () => {
  it('lists the customer\'s requests in a spine: a fixed number column, then what each one is', async () => {
    stubApi({
      'GET /v1/me/tickets': page([
        listItem(ids.a, 'OBR-1045', '2026-10-14T10:00:00.000Z'),
        listItem(ids.b, 'OBR-1042', '2026-10-12T12:14:00.000Z', { kind: 'FOLLOW_UP', ticketId: ids.c }),
      ]),
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const rows = [...shadow(element).querySelectorAll('[part~="ticket"]')];
    expect(rows.map((row) => text(row.querySelector('[part~="ticket-number"]')))).toEqual(['OBR-1045', 'OBR-1042']);
    expect(text(rows[0])).toContain('Consulta del 14 oct 2026');
    expect(text(rows[1])).toContain('Sigue una consulta cerrada');
    expect(text(shadow(element).querySelector('h2'))).toBe('Mis consultas');
  });

  it('says it is loading until the first page arrives', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({ 'GET /v1/me/tickets': () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    expect(text(shadow(element).querySelector('[role="status"]'))).toBe('Cargando…');
    release(page([]));
    await settle(element);
    expect(shadow(element).querySelector('[role="status"]')).toBeNull();
  });

  it('shows an empty state with Tasu when there are no requests yet', async () => {
    stubApi({ 'GET /v1/me/tickets': page([]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    expect(text(shadow(element).querySelector('[part~="state"]'))).toContain('Todavía no tienes consultas');
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
  });

  it('explains a failure by its code and loads again on request', async () => {
    const api = stubApi({ 'GET /v1/me/tickets': [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')])] });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const alert = shadow(element).querySelector('[role="alert"]');
    expect(text(alert)).toContain('No pudimos confirmar tu sesión en este momento');
    alert?.querySelector('button')?.click();
    await settle(element);
    expect(api.calls).toHaveLength(2);
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(1);
  });

  it('pages back through older requests with the cursor the API gave', async () => {
    const api = stubApi({
      'GET /v1/me/tickets?limit=20': page([listItem(ids.a, 'OBR-2', '2026-10-14T10:00:00.000Z')], 'next-page'),
      'GET /v1/me/tickets?limit=20&cursor=next-page': page([listItem(ids.b, 'OBR-1', '2026-10-01T10:00:00.000Z')]),
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const more = shadow(element).querySelector<HTMLButtonElement>('[part~="load-more"]');
    expect(text(more)).toBe('Ver consultas anteriores');
    more?.click();
    await settle(element);
    expect(api.calls.map((call) => call.path)).toEqual(['/v1/me/tickets?limit=20', '/v1/me/tickets?limit=20&cursor=next-page']);
    expect([...shadow(element).querySelectorAll('[part~="ticket-number"]')].map(text)).toEqual(['OBR-2', 'OBR-1']);
    expect(shadow(element).querySelector('[part~="load-more"]')).toBeNull();
  });

  it('tells the host which request the customer opened, and when they ask for a new one', async () => {
    stubApi({ 'GET /v1/me/tickets': page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')]) });
    const events = recordEvents('tasuke:ticket-selected', 'tasuke:new-ticket-requested');
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    shadow(element).querySelector<HTMLButtonElement>('[part~="ticket"] button')?.click();
    shadow(element).querySelector<HTMLButtonElement>('[part~="new-ticket"]')?.click();
    expect(events).toEqual([
      { type: 'tasuke:ticket-selected', detail: { ticketId: ids.a } },
      { type: 'tasuke:new-ticket-requested', detail: {} },
    ]);
  });

  it('reads in English with lang="en"', async () => {
    stubApi({ 'GET /v1/me/tickets': page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets', { lang: 'en' });
    expect(text(shadow(element).querySelector('h2'))).toBe('My requests');
    expect(text(shadow(element).querySelector('[part~="ticket"]'))).toContain('Request of Oct 14, 2026');
  });

  it('loads again when asked, for a host that knows something changed', async () => {
    const api = stubApi({ 'GET /v1/me/tickets': [page([]), page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')])] });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    await element.reload();
    await settle(element);
    expect(api.calls).toHaveLength(2);
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(1);
  });

  it('keeps the requests it has when an older page fails, says why and lets the customer try again', async () => {
    const api = stubApi({
      'GET /v1/me/tickets?limit=20': page([listItem(ids.a, 'OBR-2', '2026-10-14T10:00:00.000Z')], 'next-page'),
      'GET /v1/me/tickets?limit=20&cursor=next-page': [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), page([listItem(ids.b, 'OBR-1', '2026-10-01T10:00:00.000Z')])],
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    shadow(element).querySelector<HTMLButtonElement>('[part~="load-more"]')?.click();
    await settle(element);
    expect(text(shadow(element).querySelector('[role="alert"]'))).toContain('No pudimos confirmar tu sesión en este momento');
    expect([...shadow(element).querySelectorAll('[part~="ticket-number"]')].map(text)).toEqual(['OBR-2']);
    shadow(element).querySelector<HTMLButtonElement>('[part~="load-more"]')?.click();
    await settle(element);
    expect(api.calls).toHaveLength(3);
    expect([...shadow(element).querySelectorAll('[part~="ticket-number"]')].map(text)).toEqual(['OBR-2', 'OBR-1']);
    expect(shadow(element).querySelector('[role="alert"]')).toBeNull();
  });
});
