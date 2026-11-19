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
  it('lists the customer\'s requests as cards: the number, then what each one is', async () => {
    stubApi({
      'GET /v1/me/tickets': page([
        listItem(ids.a, 'OBR-1045', '2026-10-14T10:00:00.000Z', null, { subject: '' }), // a request whose subject is empty is named by its day
        listItem(ids.b, 'OBR-1042', '2026-10-12T12:14:00.000Z', { kind: 'FOLLOW_UP', ticketId: ids.c }),
      ]),
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const rows = [...shadow(element).querySelectorAll('[part~="ticket"]')];
    expect(rows.map((row) => text(row.querySelector('[part~="ticket-number"]')))).toEqual(['OBR-1045', 'OBR-1042']);
    expect(text(rows[0])).toContain('Consulta del 14 oct 2026');
    expect(text(rows[1])).toContain('Sigue una consulta cerrada');
    expect(text(shadow(element).querySelector('h2'))).toBe('Tus consultas');
  });

  it('says it is loading until the first page arrives', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({ 'GET /v1/me/tickets': () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    expect(text(shadow(element).querySelector('[role="status"]'))).toBe('Cargando…');
    // ADR-0107 point 9: a skeleton with the shape of the list, hidden from assistive technology, which hears «Cargando…».
    const skeleton = shadow(element).querySelector('[part~="skeleton"]');
    expect(skeleton?.getAttribute('data-shape')).toBe('list');
    expect(skeleton?.querySelector('[aria-hidden="true"]')?.children.length).toBeGreaterThan(1);
    release(page([]));
    await settle(element);
    // «Cargando…» is gone; what stays is the empty live region of the reload notice, which says nothing.
    expect(shadow(element).querySelector('[part~="skeleton"]')).toBeNull();
    expect([...shadow(element).querySelectorAll('[role="status"]')].map(text).filter((said) => said !== '')).toEqual([]);
  });

  it('shows an empty state with Tasu when there are no requests yet', async () => {
    stubApi({ 'GET /v1/me/tickets': page([]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    expect(text(shadow(element).querySelector('[part~="state"]'))).toContain('Todavía no tienes consultas');
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
  });

  // ADR-0107 point 9: the empty state explains the channel in three steps, with no promise of a response time.
  it('explains how it works in three steps when there are no requests yet', async () => {
    stubApi({ 'GET /v1/me/tickets': page([]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const how = shadow(element).querySelector('[part~="how-it-works"]');
    expect(text(how?.querySelector('h2'))).toBe('Cómo funciona');
    expect([...(how?.querySelectorAll('li') ?? [])].map((step) => text(step.querySelector('strong')))).toEqual(['Escribe tu consulta', 'Soporte la revisa', 'Sigue el caso']);
    expect(text(how)).not.toMatch(/\b(hora|horas|minuto|minutos|enseguida|inmediat)/i);
  });

  it('explains a failure by its code and loads again on request', async () => {
    const api = stubApi({ 'GET /v1/me/tickets': [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')])] });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const alert = shadow(element).querySelector('[role="alert"]');
    expect(text(alert?.querySelector('.state-title'))).toBe('No pudimos completar esto');
    expect(text(alert)).toContain('No pudimos confirmar tu sesión en este momento');
    expect(alert?.querySelector('button')?.className).toBe('action');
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
    stubApi({ 'GET /v1/me/tickets': page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z', null, { subject: '' })]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets', { lang: 'en' });
    expect(text(shadow(element).querySelector('h2'))).toBe('Your requests');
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

  // Show then revalidate: a reload never swaps the requests on screen for a skeleton, and a failed reload keeps them.
  it('keeps the requests on screen while it reads them again, and when that read fails', async () => {
    let release: (response: Response) => void = () => undefined;
    stubApi({
      'GET /v1/me/tickets': [
        page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')]),
        () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response,
        respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'),
      ],
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    void element.reload();
    await settle(element);
    expect(shadow(element).querySelector('[part~="skeleton"]')).toBeNull();
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(1);
    release(page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z'), listItem(ids.b, 'OBR-2', '2026-10-15T10:00:00.000Z')]));
    await settle(element);
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(2);
    await element.reload();
    await settle(element);
    expect(shadow(element).querySelector('[role="alert"]')).toBeNull();
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(2);
  });

  // T4 review R3-001: a failed quiet reload keeps the list, but says so, politely, with a way to try again.
  it('says the list could not be updated when a reload fails, keeps it, and clears the notice once a retry succeeds', async () => {
    const api = stubApi({
      'GET /v1/me/tickets': [
        page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')]),
        respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'),
        page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z'), listItem(ids.b, 'OBR-2', '2026-10-15T10:00:00.000Z')]),
      ],
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const notice = () => shadow(element).querySelector('[part~="refresh-notice"]');
    expect(notice()?.getAttribute('role')).toBe('status');
    expect(text(notice())).toBe('');
    await element.reload();
    await settle(element);
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(1);
    expect(shadow(element).querySelector('[role="alert"]')).toBeNull();
    expect(text(notice())).toContain('No pudimos actualizar tus consultas.');
    const retry = notice()?.querySelector<HTMLButtonElement>('[part~="refresh-retry"]');
    expect(text(retry)).toBe('Reintentar');
    retry?.focus();
    retry?.click();
    await settle(element);
    expect(api.calls).toHaveLength(3);
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(2);
    expect(text(notice())).toBe('');
    // The retry control is gone: focus lands on the first request, never on the document.
    expect(shadow(element).activeElement).toBe(shadow(element).querySelector('[part~="ticket-button"]'));
  });

  // T4 review R3-002: a reload replaces the first page; an older page asked for before that answer belongs to the old one and is dropped.
  it('keeps the fresh first page when an older page asked for during a reload answers after it', async () => {
    let releaseReload: (response: Response) => void = () => undefined;
    let releaseMore: (response: Response) => void = () => undefined;
    stubApi({
      'GET /v1/me/tickets?limit=20': [page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')], 'page-2'), () => new Promise<Response>((resolve) => (releaseReload = resolve)) as unknown as Response],
      'GET /v1/me/tickets?limit=20&cursor=page-2': () => new Promise<Response>((resolve) => (releaseMore = resolve)) as unknown as Response,
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    void element.reload();
    await settle(element);
    shadow(element).querySelector<HTMLButtonElement>('[part~="load-more"]')?.click();
    await settle(element);
    releaseReload(page([listItem(ids.b, 'OBR-2', '2026-10-15T10:00:00.000Z'), listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')]));
    await settle(element);
    releaseMore(page([listItem(ids.c, 'OBR-0', '2026-10-01T10:00:00.000Z')]));
    await settle(element);
    expect([...shadow(element).querySelectorAll('[part~="ticket-number"]')].map(text)).toEqual(['OBR-2', 'OBR-1']);
    expect(shadow(element).querySelector('[part~="older-tickets"]')).toBeNull();
  });

  it('adds an older page that answers while a reload is still reading, and is not left loading when that reload fails', async () => {
    let failReload: (response: Response) => void = () => undefined;
    let releaseMore: (response: Response) => void = () => undefined;
    stubApi({
      'GET /v1/me/tickets?limit=20': [page([listItem(ids.a, 'OBR-2', '2026-10-14T10:00:00.000Z')], 'page-2'), () => new Promise<Response>((resolve) => (failReload = resolve)) as unknown as Response],
      'GET /v1/me/tickets?limit=20&cursor=page-2': () => new Promise<Response>((resolve) => (releaseMore = resolve)) as unknown as Response,
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    shadow(element).querySelector<HTMLButtonElement>('[part~="load-more"]')?.click();
    await settle(element);
    void element.reload();
    await settle(element);
    releaseMore(page([listItem(ids.b, 'OBR-1', '2026-10-01T10:00:00.000Z')], 'page-3'));
    await settle(element);
    failReload(respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'));
    await settle(element);
    expect([...shadow(element).querySelectorAll('[part~="ticket-number"]')].map(text)).toEqual(['OBR-2', 'OBR-1']);
    const more = shadow(element).querySelector('[part~="load-more"]');
    expect(more?.getAttribute('aria-disabled')).toBe('false');
    expect(text(more)).toBe('Ver consultas anteriores');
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

  // ADR-0043: each request is named by the customer's own subject and shows a fixed label for the category of its status, in a neutral tint (the accent is for actions).
  it('names each request by its subject and labels its status by category, with the day it was opened', async () => {
    stubApi({
      'GET /v1/me/tickets': page([
        listItem(ids.a, 'OBR-1045', '2026-10-14T10:00:00.000Z', null, { subject: 'Cambio de administrador de la cuenta', statusCategory: 'NEW' }),
        listItem(ids.b, 'OBR-1042', '2026-10-13T10:00:00.000Z', null, { subject: 'No puedo subir el libro de obra', statusCategory: 'WAITING_CUSTOMER' }),
        listItem(ids.c, 'OBR-1031', '2026-10-06T10:00:00.000Z', null, { subject: 'Las fotos del avance no aparecen', statusCategory: 'SOLVED' }),
      ]),
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const rows = [...shadow(element).querySelectorAll('[part~="ticket"]')];
    // Grouped by what they ask of the customer (ADR-0107 point 6): the one waiting for them first.
    expect(rows.map((row) => text(row.querySelector('[part~="ticket-subject"]')))).toEqual(['No puedo subir el libro de obra', 'Cambio de administrador de la cuenta', 'Las fotos del avance no aparecen']);
    expect(rows.map((row) => text(row.querySelector('[part~="status"]')))).toEqual(['Esperamos tu respuesta', 'Recibido', 'Resuelto']);
    expect(rows.map((row) => row.querySelector('[part~="status"]')?.getAttribute('part'))).toEqual(['status status-waiting-customer', 'status status-new', 'status status-solved']);
    expect(text(rows[1]?.querySelector('[part~="ticket-meta"]'))).toContain('14 oct');
    // ADR-0107 point 3: the status that asks something of the customer carries a clock as well as its words, never colour alone.
    expect(rows[0]?.querySelector('[part~="status"] svg.clock')).not.toBeNull();
    expect(rows[1]?.querySelector('[part~="status"] svg')).toBeNull();
    expect(shadow(element).querySelector('[part~="seal"]')).toBeNull(); // the seal is the thread header's only
  });

  // ADR-0107 point 15: a solved request says when it was solved; without a date (an older API), its label alone.
  it('says «Resuelta el …» on a solved request that has the date, and nothing more on one without it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-11T09:00:00.000Z'));
    try {
      stubApi({
        'GET /v1/me/tickets': page([
          listItem(ids.a, 'OBR-1045', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'SOLVED', solvedAt: '2026-10-24T15:00:00.000Z' }),
          listItem(ids.b, 'OBR-1042', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'SOLVED' }),
        ]),
      });
      const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
      const [dated, undated] = [...shadow(element).querySelectorAll('[part~="ticket"]')];
      expect(text(dated?.querySelector('[part~="solved-on"]'))).toBe('Resuelta el 24 oct');
      expect(text(dated?.querySelector('[part~="status"]'))).toBe('Resuelto');
      expect(undated?.querySelector('[part~="solved-on"]')).toBeNull();
      expect(text(undated?.querySelector('[part~="status"]'))).toBe('Resuelto');
    } finally {
      vi.useRealTimers();
    }
  });

  it('labels the six categories in English with lang="en"', async () => {
    const categories = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const;
    stubApi({ 'GET /v1/me/tickets': page(categories.map((statusCategory, i) => listItem(`0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e0${i}`, `OBR-${i}`, '2026-10-14T10:00:00.000Z', null, { statusCategory }))) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets', { lang: 'en' });
    expect([...shadow(element).querySelectorAll('[part~="status"]')].map(text)).toEqual(['Waiting for your reply', 'Received', 'In progress', 'On hold', 'Solved', 'Closed']);
    expect([...shadow(element).querySelectorAll('[part~="ticket-group"] h3')].map(text)).toEqual(['Waiting for your reply', 'In progress', 'Solved and closed']);
  });

  // ADR-0107 point 6: the full list groups by what each request asks of the customer; a closed one keeps its dashed edge.
  it('groups the full list in «Esperan tu respuesta», «En curso» and «Resueltas y cerradas», closed ones dashed', async () => {
    stubApi({
      'GET /v1/me/tickets': page([
        listItem(ids.a, 'OBR-5', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'CLOSED' }),
        listItem(ids.b, 'OBR-4', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'OPEN' }),
        listItem(ids.c, 'OBR-3', '2026-10-12T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' }),
        listItem('0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c04', 'OBR-2', '2026-10-11T10:00:00.000Z', null, { statusCategory: 'ON_HOLD' }),
      ]),
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const groups = [...shadow(element).querySelectorAll('[part~="ticket-group"]')];
    expect(groups.map((group) => text(group.querySelector('h3')))).toEqual(['Esperan tu respuesta', 'En curso', 'Resueltas y cerradas']);
    expect(groups.map((group) => [...group.querySelectorAll('[part~="ticket-number"]')].map(text))).toEqual([['OBR-3'], ['OBR-4', 'OBR-2'], ['OBR-5']]);
    expect(groups.map((group) => group.querySelector('ol')?.getAttribute('aria-labelledby'))).toEqual(groups.map((group) => group.querySelector('h3')?.id));
    expect([...shadow(element).querySelectorAll('[part~="ticket"]')].map((row) => row.getAttribute('data-category'))).toEqual(['WAITING_CUSTOMER', 'OPEN', 'ON_HOLD', 'CLOSED']);
  });

  // T10a review: regrouping an older page would insert requests above what the customer is reading. The groups cover the first page only; older pages go below.
  it('appends older pages below the groups, in «Consultas anteriores» and in the API\'s order, leaving the groups as they were', async () => {
    const older = (n: number) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f0${n}`;
    stubApi({
      'GET /v1/me/tickets?limit=20': page(
        [
          listItem(ids.a, 'OBR-9', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'OPEN' }),
          listItem(ids.b, 'OBR-8', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' }),
        ],
        'page-2',
      ),
      'GET /v1/me/tickets?limit=20&cursor=page-2': page(
        [
          listItem(older(1), 'OBR-7', '2026-10-01T10:00:00.000Z', null, { statusCategory: 'SOLVED' }),
          listItem(older(2), 'OBR-6', '2026-09-30T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' }),
          listItem(ids.a, 'OBR-9', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'OPEN' }), // listed twice: pages are not a snapshot
        ],
        'page-3',
      ),
      'GET /v1/me/tickets?limit=20&cursor=page-3': page([listItem(older(3), 'OBR-5', '2026-09-29T10:00:00.000Z', null, { statusCategory: 'OPEN' })]),
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const groupsOf = () => [...shadow(element).querySelectorAll('[part~="ticket-group"]')].map((group) => [text(group.querySelector('h3')), [...group.querySelectorAll('[part~="ticket-number"]')].map(text)]);
    const before = groupsOf();
    expect(before).toEqual([
      ['Esperan tu respuesta', ['OBR-8']],
      ['En curso', ['OBR-9']],
    ]);
    const more = () => shadow(element).querySelector<HTMLButtonElement>('[part~="load-more"]');
    more()?.focus();
    more()?.click();
    await settle(element);
    expect(groupsOf()).toEqual(before);
    const section = shadow(element).querySelector('[part~="older-tickets"]');
    expect(text(section?.querySelector('h3'))).toBe('Consultas anteriores');
    expect(section?.querySelector('ol')?.getAttribute('aria-labelledby')).toBe(section?.querySelector('h3')?.id);
    expect([...(section?.querySelectorAll('[part~="ticket-number"]') ?? [])].map(text)).toEqual(['OBR-7', 'OBR-6']);
    // Everything in reading order: the groups, then the older requests, then the way to more.
    expect([...shadow(element).querySelectorAll('[part~="ticket-number"], [part~="load-more"]')].map((node) => (node.matches('[part~="load-more"]') ? 'more' : text(node)))).toEqual(['OBR-8', 'OBR-9', 'OBR-7', 'OBR-6', 'more']);
    expect(shadow(element).activeElement).toBe(more()); // focus stays on the control the customer pressed
    more()?.click();
    await settle(element);
    expect(groupsOf()).toEqual(before);
    expect([...(section?.querySelectorAll('[part~="ticket-number"]') ?? [])].map(text)).toEqual(['OBR-7', 'OBR-6', 'OBR-5']);
    expect(more()).toBeNull();
    // With no more pages the control is gone: focus lands on the first request it brought.
    expect(shadow(element).activeElement).toBe([...(section?.querySelectorAll('[part~="ticket-button"]') ?? [])][2]);
  });

  it('keeps focus on a request when the last older page brings only requests already listed', async () => {
    stubApi({
      'GET /v1/me/tickets?limit=20': page(
        [listItem(ids.a, 'OBR-9', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'OPEN' }), listItem(ids.b, 'OBR-8', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'SOLVED' })],
        'page-2',
      ),
      'GET /v1/me/tickets?limit=20&cursor=page-2': page([listItem(ids.b, 'OBR-8', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'SOLVED' })]),
    });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    const more = shadow(element).querySelector<HTMLButtonElement>('[part~="load-more"]');
    more?.focus();
    more?.click();
    await settle(element);
    expect(shadow(element).querySelector('[part~="load-more"]')).toBeNull();
    // The pressed control is gone and nothing new came: focus lands on the last request of the list, never on the document.
    const rows = [...shadow(element).querySelectorAll('[part~="ticket-button"]')];
    expect(shadow(element).activeElement).toBe(rows.at(-1));
    expect(document.activeElement).toBe(element);
  });

  it('leaves out a group with no requests', async () => {
    stubApi({ 'GET /v1/me/tickets': page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z', null, { statusCategory: 'SOLVED' })]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    expect([...shadow(element).querySelectorAll('[part~="ticket-group"] h3')].map(text)).toEqual(['Resueltas y cerradas']);
  });
});

// ADR-0107 point 6: the home of the launcher. The greeting is the launcher's header; the view brings the request waiting for the customer first, then «Nueva consulta», then the recent ones.
describe('<tasuke-my-tickets layout="home">', () => {
  const mountHome = () => mount<TasukeMyTickets>('tasuke-my-tickets', { layout: 'home' });

  it('highlights the request waiting for the customer first, then «Nueva consulta», then the recent ones', async () => {
    stubApi({
      'GET /v1/me/tickets': page([
        listItem(ids.a, 'OBR-1045', '2026-10-14T10:00:00.000Z', null, { subject: 'Cambio de administrador', statusCategory: 'NEW' }),
        listItem(ids.b, 'OBR-1042', '2026-10-13T10:00:00.000Z', null, { subject: 'No puedo subir el libro de obra', statusCategory: 'WAITING_CUSTOMER' }),
        listItem(ids.c, 'OBR-1031', '2026-10-06T10:00:00.000Z', null, { subject: 'Las fotos no aparecen', statusCategory: 'SOLVED' }),
      ]),
    });
    const element = await mountHome();
    const card = shadow(element).querySelector('[part~="home-card"]');
    const waiting = card?.querySelector('[part~="waiting-ticket"]');
    expect(text(waiting)).toContain('OBR-1042');
    expect(text(waiting)).toContain('No puedo subir el libro de obra');
    expect(text(waiting?.querySelector('[part~="status"]'))).toBe('Esperamos tu respuesta');
    expect(card?.querySelector('[part~="new-ticket"]')?.compareDocumentPosition(waiting as Node)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    // The highlighted request is not listed twice.
    expect([...shadow(element).querySelectorAll('[part~="ticket"] [part~="ticket-number"]')].map(text)).toEqual(['OBR-1045', 'OBR-1031']);
    expect(text(shadow(element).querySelector('[part~="recent"] h2'))).toBe('Tus consultas recientes');
    expect(shadow(element).querySelector('[part~="ticket-group"]')).toBeNull();
  });

  it('opens the highlighted request, asks for a new one, and asks for all of them', async () => {
    stubApi({ 'GET /v1/me/tickets': page([listItem(ids.b, 'OBR-1042', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' })]) });
    const events = recordEvents('tasuke:ticket-selected', 'tasuke:new-ticket-requested', 'tasuke:all-tickets-requested');
    const element = await mountHome();
    shadow(element).querySelector<HTMLButtonElement>('[part~="waiting-ticket"]')?.click();
    shadow(element).querySelector<HTMLButtonElement>('[part~="new-ticket"]')?.click();
    const all = shadow(element).querySelector<HTMLButtonElement>('[part~="all-tickets"]');
    expect(text(all)).toBe('Ver todas tus consultas');
    all?.click();
    expect(events).toEqual([
      { type: 'tasuke:ticket-selected', detail: { ticketId: ids.b } },
      { type: 'tasuke:new-ticket-requested', detail: {} },
      { type: 'tasuke:all-tickets-requested', detail: {} },
    ]);
  });

  it('shows at most three recent requests, and no highlight when nothing waits for the customer', async () => {
    stubApi({ 'GET /v1/me/tickets': page([1, 2, 3, 4, 5].map((n) => listItem(`0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c1${n}`, `OBR-${n}`, '2026-10-14T10:00:00.000Z', null, { statusCategory: 'OPEN' }))) });
    const element = await mountHome();
    expect(shadow(element).querySelector('[part~="waiting-ticket"]')).toBeNull();
    expect(shadow(element).querySelector('[part~="home-card"] [part~="new-ticket"]')).not.toBeNull();
    expect([...shadow(element).querySelectorAll('[part~="ticket-number"]')].map(text)).toEqual(['OBR-1', 'OBR-2', 'OBR-3']);
    expect(shadow(element).querySelector('[part~="load-more"]')).toBeNull();
  });

  it('with no requests yet, offers «Nueva consulta» and explains how it works', async () => {
    stubApi({ 'GET /v1/me/tickets': page([]) });
    const element = await mountHome();
    expect(text(shadow(element).querySelector('[part~="state"]'))).toContain('Todavía no tienes consultas');
    expect(shadow(element).querySelector('[part~="new-ticket"]')).not.toBeNull();
    expect(shadow(element).querySelectorAll('[part~="how-it-works"] li')).toHaveLength(3);
    expect(shadow(element).querySelector('[part~="all-tickets"]')).toBeNull();
  });

  it('loads as a skeleton with the shape of the home', async () => {
    stubApi({ 'GET /v1/me/tickets': () => new Promise<Response>(() => undefined) as unknown as Response });
    const element = await mountHome();
    const skeleton = shadow(element).querySelector('[part~="skeleton"]');
    expect(skeleton?.getAttribute('data-shape')).toBe('home');
    // The outline of the home: a raised card holding «Nueva consulta», then the title of the recent requests and three of them.
    expect(skeleton?.querySelector('.bone-card.raised > .bone-tap')).not.toBeNull();
    expect(skeleton?.querySelectorAll('.bone-recent > .bone-line')).toHaveLength(1);
    expect(skeleton?.querySelectorAll('.bone-recent > .bone-row')).toHaveLength(3);
  });

  // The home climbs over the launcher's header (--_overlap): a failure sits inside the raised card too, never across the header and the ground.
  it('explains a failure inside the home card, and loads again on request', async () => {
    const api = stubApi({ 'GET /v1/me/tickets': [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')])] });
    const element = await mountHome();
    const alert = shadow(element).querySelector('[part~="home-card"] [role="alert"]');
    expect(text(alert)).toContain('No pudimos confirmar tu sesión en este momento');
    alert?.querySelector('button')?.click();
    await settle(element);
    expect(api.calls).toHaveLength(2);
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(1);
  });

  it('keeps the home when a reload fails, and says below it that the list could not be updated', async () => {
    stubApi({ 'GET /v1/me/tickets': [page([listItem(ids.a, 'OBR-1', '2026-10-14T10:00:00.000Z')]), respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE')] });
    const element = await mountHome();
    await element.reload();
    await settle(element);
    expect(shadow(element).querySelectorAll('[part~="ticket"]')).toHaveLength(1);
    // Below the home card, which climbs over the launcher's header: nothing above the requests moves.
    expect(text(shadow(element).querySelector('.foot [part~="refresh-notice"][role="status"]'))).toContain('No pudimos actualizar tus consultas.');
  });

  it('says what is wrong with its configuration inside the home card', async () => {
    stubApi({});
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets', { layout: 'home', 'product-key': 'prod-1', 'group-key': 'group-1' });
    expect(text(shadow(element).querySelector('[part~="home-card"] [part~="state"]'))).toContain('clave de producto y una de grupo');
  });

  it('reads in English with lang="en"', async () => {
    stubApi({ 'GET /v1/me/tickets': page([listItem(ids.b, 'OBR-1042', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'OPEN' })]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets', { layout: 'home', lang: 'en' });
    expect(text(shadow(element).querySelector('[part~="recent"] h2'))).toBe('Your recent requests');
    expect(text(shadow(element).querySelector('[part~="new-ticket"]'))).toBe('New request');
  });

  // ADR-0116 §8 and §12: a request opened through a group's widget shows the alias it was opened with, and its number keeps the product's prefix.
  it('shows the alias label a request was opened with, beside its number', async () => {
    stubApi({ 'GET /v1/me/tickets': page([listItem(ids.a, 'FAC-12', '2026-10-14T10:00:00.000Z', null, { aliasLabel: 'Facturas' }), listItem(ids.b, 'OBR-3', '2026-10-12T10:00:00.000Z')]) });
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets', { 'group-key': 'group-1' });
    const rows = [...shadow(element).querySelectorAll('[part~="ticket"]')];
    expect(rows.map((row) => text(row.querySelector('[part~="ticket-alias"]')))).toEqual(['Facturas', '']);
    expect(text(rows[0]?.querySelector('[part~="ticket-number"]'))).toBe('FAC-12');
  });

  it('says the product key and the group key cannot go together, and reads nothing', async () => {
    const api = stubApi({});
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets', { 'product-key': 'prod-1', 'group-key': 'group-1' });
    expect(text(shadow(element).querySelector('[part~="state"]'))).toContain('clave de producto y una de grupo');
    expect([...api.calls, ...api.appearanceCalls]).toEqual([]);
  });
});
