import { TasukeApiError } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubXhr } from '../../elements/__tests__/support.js';
import { WidgetApi } from '../widget-api.js';

const json = (status: number, body: unknown, type = 'application/json'): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });
const problem = (status: number, code: string, extensions: Readonly<Record<string, unknown>> = {}): Response =>
  json(status, { type: `https://errors.example.test/${code}`, title: 'x', status, detail: 'x', instance: '/v1/x', code, ...extensions }, 'application/problem+json');

const customerView = { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c04', number: 'OBR-1', createdAt: '2026-10-12T12:00:00.000Z', viewer: 'CONTACT', messages: [] };

function apiWith(responses: Response[], tokens: string[] = ['t1', 't2', 't3']) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  const getToken = vi.fn<(request: { forceRefresh: boolean }) => string>();
  for (const token of tokens) getToken.mockReturnValueOnce(token);
  const api = new WidgetApi({ apiUrl: 'https://desk.example.test/', productKey: 'prod-1', getToken, fetch });
  const sent = (call: number) => {
    const [url, init] = fetch.mock.calls[call] ?? [];
    return { url: url instanceof Request ? url.url : url?.toString(), headers: new Headers(init?.headers), method: init?.method, body: typeof init?.body === 'string' ? init.body : '' };
  };
  return { api, fetch, getToken, sent };
}

describe('WidgetApi', () => {
  it('sends the product key and the customer token with every call', async () => {
    const { api, sent } = apiWith([json(200, { items: [], nextCursor: null })]);
    await api.listMyTickets();
    expect(sent(0).url).toBe('https://desk.example.test/v1/me/tickets?limit=20');
    expect(sent(0).headers.get('product-key')).toBe('prod-1');
    expect(sent(0).headers.get('authorization')).toBe('Bearer t1');
  });

  it('passes the cursor of the previous page untouched', async () => {
    const { api, sent } = apiWith([json(200, { items: [], nextCursor: null })]);
    await api.listMyTickets('opaque+cursor/=');
    expect(sent(0).url).toBe('https://desk.example.test/v1/me/tickets?limit=20&cursor=opaque%2Bcursor%2F%3D');
  });

  // The launcher's count and the view that opens meanwhile read the same first page: one request answers both.
  it('reads the first page once while a read of it is in flight, and keeps it as the known first page', async () => {
    const first = { items: [], nextCursor: 'next' };
    const { api, fetch } = apiWith([json(200, first), json(200, { items: [], nextCursor: null })]);
    expect(api.knownFirstPage).toBeUndefined();
    const [a, b] = await Promise.all([api.listMyTickets(), api.listMyTickets()]);
    expect(a).toEqual(first);
    expect(b).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(api.knownFirstPage).toEqual(first);
    await api.listMyTickets('next'); // an older page is never shared, nor kept as the first one
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(api.knownFirstPage).toEqual(first);
  });

  it('reads the first page again once the previous read answered, and after a failed one', async () => {
    const { api, fetch } = apiWith([problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), json(200, { items: [], nextCursor: null }), json(200, { items: [], nextCursor: null })]);
    await expect(api.listMyTickets()).rejects.toMatchObject({ status: 503 });
    expect(api.knownFirstPage).toBeUndefined();
    await api.listMyTickets();
    await api.listMyTickets();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('forgets the known first page once the customer opens a request or replies, and never keeps a read that started before', async () => {
    const { api } = apiWith([json(200, { items: [], nextCursor: null }), json(201, { id: customerView.id, number: 'OBR-1' }), json(200, { items: [], nextCursor: null }), json(201, { ticketId: customerView.id, messageId: customerView.id })]);
    await api.listMyTickets();
    expect(api.knownFirstPage).toBeDefined();
    await api.openTicket({ body: 'Hola' });
    expect(api.knownFirstPage).toBeUndefined();
    const before = api.listMyTickets();
    await api.reply(customerView.id, 'Gracias');
    await before;
    expect(api.knownFirstPage).toBeUndefined();
  });

  // Topics change with the product's configuration, not while a customer writes: one read per client serves every visit to the form.
  it('reads the topics once per client and keeps them, and reads them again after a failed read', async () => {
    const topics = { items: [{ id: customerView.id, name: 'Facturación', parentTopicId: null, depth: 1 }] };
    const { api, fetch } = apiWith([problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), json(200, topics)]);
    expect(api.knownTopics).toBeUndefined();
    await expect(api.listTopics()).rejects.toMatchObject({ status: 503 });
    expect(api.knownTopics).toBeUndefined();
    const [a, b] = await Promise.all([api.listTopics(), api.listTopics()]);
    await api.listTopics();
    expect([a, b]).toEqual([topics, topics]);
    expect(api.knownTopics).toEqual(topics);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('asks the host for a fresh token and repeats the call once when the API refuses the token', async () => {
    const { api, getToken, sent } = apiWith([problem(401, 'CUSTOMER_AUTHENTICATION_FAILED'), json(200, { items: [], nextCursor: null })]);
    await expect(api.listMyTickets()).resolves.toEqual({ items: [], nextCursor: null });
    expect(getToken.mock.calls).toEqual([[{ forceRefresh: false }], [{ forceRefresh: true }]]);
    expect(sent(1).headers.get('authorization')).toBe('Bearer t2');
  });

  it('gives up after the fresh token is refused too', async () => {
    const { api, fetch } = apiWith([problem(401, 'CUSTOMER_AUTHENTICATION_FAILED'), problem(401, 'CUSTOMER_AUTHENTICATION_FAILED')]);
    await expect(api.listMyTickets()).rejects.toMatchObject({ status: 401, code: 'CUSTOMER_AUTHENTICATION_FAILED' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not repeat a call the API refused for another reason', async () => {
    const { api, fetch } = apiWith([problem(409, 'CONVERSATION_CLOSED')]);
    await expect(api.reply(customerView.id, 'hola')).rejects.toBeInstanceOf(TasukeApiError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  // ADR-0095 section 7: a reply to a ticket moved to another product is refused with the fixed reason MOVED, read from the problem body.
  it('keeps the fixed reason of a refused reply, so the copy can tell a moved request apart', async () => {
    const { api } = apiWith([problem(409, 'CONVERSATION_CLOSED', { reason: 'MOVED' })]);
    await expect(api.reply(customerView.id, 'hola')).rejects.toMatchObject({ status: 409, code: 'CONVERSATION_CLOSED', reason: 'MOVED' });
  });

  it('opens a ticket with the subject only when the customer wrote one', async () => {
    const { api, sent } = apiWith([json(201, { id: customerView.id, number: 'OBR-1' }), json(201, { id: customerView.id, number: 'OBR-2' })]);
    await api.openTicket({ body: 'No puedo entrar' });
    await api.openTicket({ body: 'No puedo entrar', subject: 'Acceso' });
    expect(JSON.parse(sent(0).body)).toEqual({ body: 'No puedo entrar' });
    expect(JSON.parse(sent(1).body)).toEqual({ body: 'No puedo entrar', subject: 'Acceso' });
  });

  // ADR-0118 §8: the page and the technical data travel with the request, as the widget built them.
  it('opens a ticket with its system context', async () => {
    const { api, sent } = apiWith([json(201, { id: customerView.id, number: 'OBR-1' })]);
    const systemContext = { sourcePage: { url: 'https://app.example.com/obras/42' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1440, height: 900 }, language: 'es-CL', widgetVersion: '0.12.0' };
    await api.openTicket({ body: 'No puedo entrar', systemContext });
    expect(JSON.parse(sent(0).body)).toEqual({ body: 'No puedo entrar', systemContext });
  });

  // ADR-0118 §8: the product's context the page gave, for its PAGE fields; none is no key at all.
  it('opens a ticket with the context of the page', async () => {
    const { api, sent } = apiWith([json(201, { id: customerView.id, number: 'OBR-1' }), json(201, { id: customerView.id, number: 'OBR-2' })]);
    await api.openTicket({ body: 'No puedo entrar', context: { appVersion: '4.2.1', build: 42 } });
    await api.openTicket({ body: 'No puedo entrar', context: {} });
    expect(JSON.parse(sent(0).body)).toEqual({ body: 'No puedo entrar', context: { appVersion: '4.2.1', build: 42 } });
    expect(JSON.parse(sent(1).body)).toEqual({ body: 'No puedo entrar' });
  });

  it('returns the customer view of a ticket', async () => {
    const { api } = apiWith([json(200, customerView)]);
    await expect(api.getTicket(customerView.id)).resolves.toEqual(customerView);
  });

  it('refuses a ticket view that is not the customer one, so agent fields never reach the page', async () => {
    const { api } = apiWith([json(200, { ...customerView, viewer: 'AGENT' })]);
    await expect(api.getTicket(customerView.id)).rejects.toThrow('not a customer view');
  });

  it('replies on a ticket and reports which ticket received the message', async () => {
    const created = { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c05', ticketId: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c06' };
    const { api, sent } = apiWith([json(201, created)]);
    await expect(api.reply(customerView.id, 'Sigue igual')).resolves.toEqual(created);
    expect(sent(0).url).toBe(`https://desk.example.test/v1/tickets/${customerView.id}/messages`);
    expect(sent(0).method).toBe('POST');
  });

  it('downloads a file of a ticket as its bytes, with the product key and the customer token', async () => {
    const attachmentId = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c07';
    const { api, sent } = apiWith([new Response(new Blob(['%PDF-1.7']), { status: 200, headers: { 'content-type': 'application/pdf' } })]);
    const file = await api.downloadAttachment(customerView.id, attachmentId);
    expect(await file.text()).toBe('%PDF-1.7');
    expect(sent(0).url).toBe(`https://desk.example.test/v1/tickets/${customerView.id}/attachments/${attachmentId}`);
    expect(sent(0).headers.get('product-key')).toBe('prod-1');
    expect(sent(0).headers.get('authorization')).toBe('Bearer t1');
  });

  it('reports the host\'s failure to give a fresh token, and asks the host again on the next call', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(problem(401, 'CUSTOMER_AUTHENTICATION_FAILED'))
      .mockResolvedValueOnce(json(200, { items: [], nextCursor: null }));
    const getToken = vi.fn<(request: { forceRefresh: boolean }) => string>()
      .mockReturnValueOnce('t1')
      .mockImplementationOnce(() => {
        throw new Error('host session ended');
      })
      .mockReturnValueOnce('t3');
    const api = new WidgetApi({ apiUrl: 'https://desk.example.test', productKey: 'prod-1', getToken, fetch });
    await expect(api.listMyTickets()).rejects.toThrow('host session ended');
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(api.listMyTickets()).resolves.toEqual({ items: [], nextCursor: null });
    expect(getToken.mock.calls.at(-1)).toEqual([{ forceRefresh: true }]);
  });

  describe('uploads a customer file (ADR-0111)', () => {
    afterEach(() => vi.unstubAllGlobals());
    const file = new File(['%PDF-1.7'], 'factura.pdf', { type: 'application/pdf' });
    const uploaded = { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01', filename: 'factura.pdf', contentType: 'application/pdf', size: 8, scanStatus: 'NOT_SCANNED', expiredAt: null };

    it('posts the file to /v1/me/attachments with the token and the product key, reporting its progress', async () => {
      stubXhr();
      const { api, fetch, sent } = apiWith([json(201, uploaded)]);
      vi.stubGlobal('fetch', fetch); // the fake XMLHttpRequest sends through the global fetch
      const progress: number[] = [];
      await expect(api.uploadAttachment(file, (fraction) => progress.push(fraction))).resolves.toEqual(uploaded);
      expect(sent(0).url).toBe('https://desk.example.test/v1/me/attachments');
      expect(sent(0).method).toBe('POST');
      expect(sent(0).headers.get('product-key')).toBe('prod-1');
      expect(sent(0).headers.get('authorization')).toBe('Bearer t1');
      expect(progress).toEqual([1]);
    });

    it('answers a refusal as the API error, and repeats the upload once with a fresh token after a 401', async () => {
      stubXhr();
      const { api, fetch, sent } = apiWith([problem(401, 'CUSTOMER_AUTHENTICATION_FAILED'), problem(415, 'ATTACHMENT_TYPE_NOT_ALLOWED')]);
      vi.stubGlobal('fetch', fetch);
      const refused = await api.uploadAttachment(file, () => undefined).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(TasukeApiError);
      expect((refused as TasukeApiError).code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
      expect(sent(1).headers.get('authorization')).toBe('Bearer t2');
    });

    it('sends the pending uploads with a new request and with a reply, which may have no text', async () => {
      const { api, sent } = apiWith([json(201, { id: 'x', number: 'OBR-1' }), json(201, { id: 'm', ticketId: 'x' })]);
      await api.openTicket({ body: 'Mira', attachmentIds: ['a1'] });
      await api.reply('x', '', ['a1', 'a2']);
      expect(JSON.parse(sent(0).body)).toEqual({ body: 'Mira', attachmentIds: ['a1'] });
      expect(JSON.parse(sent(1).body)).toEqual({ body: '', attachmentIds: ['a1', 'a2'] });
    });
  });

  // ADR-0116 §2 and §9: a product group's widget names its group in the `group-key` header, never a product, and opens a request through an alias.
  describe('for a product group (group-key)', () => {
    afterEach(() => vi.unstubAllGlobals());
    function groupApi(responses: Response[]) {
      const fetch = vi.fn<typeof globalThis.fetch>();
      for (const response of responses) fetch.mockResolvedValueOnce(response);
      const api = new WidgetApi({ apiUrl: 'https://desk.example.test', groupKey: 'group-1', getToken: () => 't1', fetch });
      const sent = (call: number) => {
        const [url, init] = fetch.mock.calls[call] ?? [];
        return { url: url instanceof Request ? url.url : url?.toString(), headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined };
      };
      return { api, fetch, sent };
    }

    it('sends the group key and no product key with every call', async () => {
      const { api, sent } = groupApi([json(200, { items: [], nextCursor: null })]);
      await api.listMyTickets();
      expect([sent(0).headers.get('group-key'), sent(0).headers.has('product-key'), sent(0).headers.get('authorization')]).toEqual(['group-1', false, 'Bearer t1']);
    });

    it('reads the aliases once per client and keeps them, and reads them again after a failed read', async () => {
      const aliases = { items: [{ id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c01', label: 'Facturas', topics: [] }] };
      const { api, fetch } = groupApi([problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), json(200, aliases)]);
      await expect(api.listAliases()).rejects.toMatchObject({ status: 503 });
      expect(api.knownAliases).toBeUndefined();
      await api.listAliases();
      await api.listAliases();
      expect(api.knownAliases).toEqual(aliases);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('reads the aliases the group offers, with the topics under each', async () => {
      const aliases = { items: [{ id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c01', label: 'Facturas', topics: [] }] };
      const { api, sent } = groupApi([json(200, aliases)]);
      await expect(api.listAliases()).resolves.toEqual(aliases);
      expect(sent(0).url).toBe('https://desk.example.test/v1/me/aliases');
    });

    it('opens a request with the chosen alias and, when one was chosen, a topic under it', async () => {
      const { api, sent } = groupApi([json(201, { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c04', number: 'FAC-1' })]);
      await api.openTicket({ body: 'Hola', aliasId: 'alias-1', topicId: 'topic-1' });
      expect(sent(0).body).toEqual({ body: 'Hola', aliasId: 'alias-1', topicId: 'topic-1' });
    });

    it('uploads a file with the group key', async () => {
      stubXhr();
      const { api, fetch, sent } = groupApi([json(201, { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01', filename: 'a.pdf', contentType: 'application/pdf', size: 1, scanStatus: 'NOT_SCANNED', expiredAt: null })]);
      vi.stubGlobal('fetch', fetch);
      await api.uploadAttachment(new File(['x'], 'a.pdf'), () => undefined);
      expect([sent(0).headers.get('group-key'), sent(0).headers.has('product-key')]).toEqual(['group-1', false]);
    });
  });
});
