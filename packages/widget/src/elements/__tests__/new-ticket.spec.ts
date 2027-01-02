import { afterEach, describe, expect, it, vi } from 'vitest';
import '../new-ticket.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { ids, mount, recordEvents, respond, settle, shadow, stubApi, stubXhr, text } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  document.title = '';
});

/** The system context happy-dom yields for a page at `/` (ADR-0118 §8): asserted on its own below, so the other requests only say it is there. */
const systemContext = expect.objectContaining({ widgetVersion: 'dev' });

const field = (element: TasukeNewTicket, label: string) => {
  const root = shadow(element);
  const forId = [...root.querySelectorAll('label')].find((candidate) => text(candidate).startsWith(label))?.getAttribute('for');
  return root.getElementById(forId ?? '') as HTMLInputElement | HTMLTextAreaElement;
};
async function fill(element: TasukeNewTicket, values: { subject?: string; message?: string }): Promise<void> {
  for (const [label, value] of [['Asunto', values.subject], ['Mensaje', values.message]] as const) {
    if (value === undefined) continue;
    const control = field(element, label);
    control.value = value;
    control.dispatchEvent(new Event('input'));
  }
  await element.updateComplete;
}
/** A form on the same connection as an earlier one (the same `getToken`, so the same client), as the launcher mounts it on every visit. */
async function mountWith(getToken: () => string, attributes: Record<string, string> = { 'product-key': 'prod-1' }): Promise<TasukeNewTicket> {
  const element = document.createElement('tasuke-new-ticket') as TasukeNewTicket & { getToken?: unknown };
  element.setAttribute('api-url', 'https://desk.example.test');
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.getToken = getToken;
  document.body.append(element);
  await element.updateComplete;
  return element;
}
const held = (): { answer: () => Response; release: (response: Response) => void } => {
  let release: (response: Response) => void = () => undefined;
  return { answer: () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response, release: (response) => release(response) };
};
async function submit(element: TasukeNewTicket): Promise<void> {
  shadow(element).querySelector<HTMLButtonElement>('[part~="submit"]')?.click();
  await settle(element);
}

describe('<tasuke-new-ticket>', () => {
  it('asks for an optional subject and the message', async () => {
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    expect(text(shadow(element).querySelector('h2'))).toBe('Nueva consulta');
    expect([...shadow(element).querySelectorAll('label')].map(text)).toEqual(['Asunto (opcional)', 'Mensaje']);
    expect(field(element, 'Asunto').getAttribute('maxlength')).toBe('200');
    expect(field(element, 'Mensaje').hasAttribute('required')).toBe(true);
    expect(text(shadow(element).querySelector('[part~="submit"]'))).toBe('Enviar consulta');
  });

  it('opens the request, tells the host its id and number only, and confirms it in place of the form', async () => {
    const api = stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const events = recordEvents('tasuke:ticket-created');
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: '  No puedo entrar  ', message: '  Me dice «Usuario no encontrado».  ' });
    await submit(element);
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([{ method: 'POST', path: '/v1/tickets', body: { subject: 'No puedo entrar', body: 'Me dice «Usuario no encontrado».', systemContext } }]);
    expect(events).toEqual([{ type: 'tasuke:ticket-created', detail: { ticketId: ids.a, number: 'OBR-1050' } }]);
    // ADR-0107 point 9: a confirmation with the number and a summary, announced as a status, with focus on its heading.
    const sent = shadow(element).querySelector('[part~="sent"]');
    expect(sent?.getAttribute('role')).toBe('status');
    expect(sent?.classList.contains('raised')).toBe(true);
    const heading = sent?.querySelector('h2');
    expect(text(heading)).toBe('Enviamos tu consulta OBR-1050');
    expect(shadow(element).activeElement).toBe(heading);
    expect(text(sent?.querySelector('[part~="sent-text"]'))).toBe('Soporte la revisará y te responderá aquí. Puedes cerrar esta ventana; nada se pierde.');
    expect(sent?.querySelector('[part~="sent-check"] svg')).not.toBeNull();
    const summary = shadow(element).querySelector('[part~="sent-summary"]');
    expect(text(summary?.querySelector('h3'))).toBe('Lo que nos enviaste');
    expect([...(summary?.querySelectorAll('dt') ?? [])].map(text)).toEqual(['Asunto', 'Mensaje']); // no topic was chosen
    expect([...(summary?.querySelectorAll('dd') ?? [])].map(text)).toEqual(['No puedo entrar', 'Me dice «Usuario no encontrado».']);
    expect(shadow(element).querySelector('form')).toBeNull();
    expect([...shadow(element).querySelectorAll('[part~="sent-actions"] button')].map((button) => [text(button), button.className])).toEqual([
      ['Ver la consulta', 'action wide'],
      ['Volver al inicio', 'secondary wide'],
    ]);
  });

  // ADR-0118 §8: where the request was opened and the customer's technical data, read when they send, never the query string or the fragment.
  describe('system context', () => {
    const sentContext = (api: ReturnType<typeof stubApi>) => (api.calls.find((call) => call.method === 'POST' && call.path === '/v1/tickets')?.body as { systemContext?: unknown } | undefined)?.systemContext;

    it('sends the page and the browser as they are when the customer sends, without the query string or the fragment', async () => {
      const api = stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
      history.replaceState(null, '', '/inicio');
      document.title = 'Inicio';
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      // A single-page application moves on after the form loaded: the request says where the customer was when they sent it.
      history.pushState(null, '', '/obras/42/planos?token=secret#tab=2');
      document.title = 'Planos · Obra 42';
      await fill(element, { message: 'No carga el plano' });
      await submit(element);
      expect(sentContext(api)).toEqual({
        sourcePage: { url: 'http://localhost:3000/obras/42/planos', title: 'Planos · Obra 42' },
        os: 'Linux', // happy-dom's user agent names no known browser, so the browser is left out
        viewport: { width: innerWidth, height: innerHeight },
        language: navigator.language,
        widgetVersion: 'dev',
      });
    });

    it('sends the source-page of the host in place of the page, cleaned the same way, and follows when it changes', async () => {
      const api = stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
      history.replaceState(null, '', '/app?session=1#/obras/42');
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'source-page': '/obras/:id' });
      element.setAttribute('source-page', '/obras/:id/planos?id=42#top');
      await fill(element, { message: 'No carga el plano' });
      await submit(element);
      expect(sentContext(api)).toMatchObject({ sourcePage: { url: 'http://localhost:3000/obras/:id/planos' } });
    });
  });

  it('opens the request from the confirmation, or goes home and offers an empty form again', async () => {
    stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const events = recordEvents('tasuke:ticket-selected', 'tasuke:home-requested');
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: 'No puedo entrar', message: 'Hola' });
    await submit(element);
    shadow(element).querySelector<HTMLButtonElement>('[part~="view-ticket"]')?.click();
    shadow(element).querySelector<HTMLButtonElement>('[part~="home"]')?.click();
    await settle(element);
    expect(events).toEqual([
      { type: 'tasuke:ticket-selected', detail: { ticketId: ids.a } },
      { type: 'tasuke:home-requested', detail: {} },
    ]);
    expect(shadow(element).querySelector('[part~="sent"]')).toBeNull();
    expect(field(element, 'Asunto').value).toBe('');
    expect(field(element, 'Mensaje').value).toBe('');
    // On a host's page the empty form takes focus again, on its first field.
    expect(shadow(element).activeElement).toBe(field(element, 'Asunto'));
  });

  it('in the launcher, leaves focus to the launcher when the confirmation goes home', async () => {
    stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { layout: 'panel' });
    await fill(element, { message: 'Hola' });
    await submit(element);
    shadow(element).querySelector<HTMLButtonElement>('[part~="home"]')?.click();
    await settle(element);
    expect(shadow(element).activeElement).toBeNull();
  });

  it('summarizes only the start of a long message', async () => {
    stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { message: `${'palabra '.repeat(60)}final` });
    await submit(element);
    const excerpt = text(shadow(element).querySelector('[part~="sent-summary"] dd'));
    expect(excerpt.length).toBeLessThanOrEqual(161);
    expect(excerpt.endsWith('…')).toBe(true);
    expect(excerpt).not.toContain('final');
  });

  it('confirms in English with lang="en"', async () => {
    stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { lang: 'en' });
    const message = field(element, 'Message');
    message.value = 'Hello';
    message.dispatchEvent(new Event('input'));
    await submit(element);
    expect(text(shadow(element).querySelector('[part~="sent"] h2'))).toBe('We sent your request OBR-1050');
    expect([...shadow(element).querySelectorAll('[part~="sent-actions"] button')].map(text)).toEqual(['View the request', 'Back to the start']);
  });

  // ADR-0107: the form as cards, the topic in one and what the customer writes in the other, the submit at the foot with where the reply will be.
  it('lays the form out as two cards with the submit and where the reply will appear at its foot', async () => {
    stubApi({ 'GET /v1/me/topics': respond.json({ items: [{ id: ids.a, name: 'Facturación', parentTopicId: null, depth: 1 }] }) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const cards = [...shadow(element).querySelectorAll('form > .card')];
    expect(cards.map((card) => card.getAttribute('part'))).toEqual(['topic-card', 'message-card']);
    expect(cards[0]?.querySelector('#topic-1')).not.toBeNull();
    expect(text(cards[0]?.querySelector('#topic-hint'))).toBe('Elige el más cercano a tu consulta.');
    expect(cards[1]?.querySelector('#subject')).not.toBeNull();
    expect(cards[1]?.querySelector('#message')).not.toBeNull();
    const foot = shadow(element).querySelector('[part~="foot"]');
    expect([...(foot?.children ?? [])].map((child) => child.getAttribute('part') ?? child.className)).toEqual(['submit', 'hint']);
    expect(text(foot?.querySelector('.hint'))).toBe('Verás la respuesta en Tus consultas.');
  });

  it('keeps its own heading for a host page, and leaves the naming to the launcher\'s header in layout="panel"', async () => {
    const page = await mount<TasukeNewTicket>('tasuke-new-ticket');
    expect(shadow(page).querySelector('h2')?.classList.contains('visually-hidden')).toBe(false);
    const panel = await mount<TasukeNewTicket>('tasuke-new-ticket', { layout: 'panel' });
    expect(shadow(panel).querySelector('h2')?.classList.contains('visually-hidden')).toBe(true);
    expect(shadow(panel).querySelector('form')?.getAttribute('aria-labelledby')).toBe('title');
  });

  it('sends no subject when the customer left it blank', async () => {
    const api = stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: '   ', message: 'Hola' });
    await submit(element);
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Hola', systemContext });
  });

  it('asks for the message before sending, and sends nothing', async () => {
    const api = stubApi({});
    const events = recordEvents('tasuke:ticket-created');
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: 'Algo', message: '  ' });
    await submit(element);
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
    expect(events).toEqual([]);
    expect(field(element, 'Mensaje').getAttribute('aria-invalid')).toBe('true');
    expect(text(shadow(element).querySelector('#message-error'))).toBe('Escribe tu mensaje antes de enviar la consulta.');
  });

  it('marks the field the API refused, without repeating what was typed, and keeps the text', async () => {
    stubApi({
      'POST /v1/tickets': new Response(
        JSON.stringify({ type: 'x', title: 'x', status: 422, detail: 'x', instance: '/v1/tickets', code: 'VALIDATION_FAILED', errors: [{ pointer: '#/subject', detail: 'x' }] }),
        { status: 422, headers: { 'content-type': 'application/problem+json' } },
      ),
    });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: 'Asunto raro', message: 'Hola' });
    await submit(element);
    expect(field(element, 'Asunto').getAttribute('aria-invalid')).toBe('true');
    expect(text(shadow(element).querySelector('#subject-error'))).toBe('Revisa el asunto: una sola línea de hasta 200 caracteres.');
    expect(field(element, 'Asunto').value).toBe('Asunto raro');
    expect(field(element, 'Mensaje').value).toBe('Hola');
  });

  it('explains a refusal of the whole request by its code and keeps the text', async () => {
    stubApi({ 'POST /v1/tickets': respond.problem(409, 'PRODUCT_NOT_ACCEPTING_TICKETS') });
    const events = recordEvents('tasuke:ticket-created');
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { message: 'Hola' });
    await submit(element);
    expect(text(shadow(element).querySelector('[role="alert"]'))).toBe('Por ahora no recibimos consultas nuevas por aquí.');
    expect(field(element, 'Mensaje').value).toBe('Hola');
    expect(events).toEqual([]);
  });

  it('sends once even when the button is pressed twice', async () => {
    const api = stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { message: 'Hola' });
    shadow(element).querySelector<HTMLButtonElement>('[part~="submit"]')?.click();
    shadow(element).querySelector<HTMLButtonElement>('[part~="submit"]')?.click();
    await settle(element);
    expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
  });

  it('reads in English with lang="en"', async () => {
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { lang: 'en' });
    expect([...shadow(element).querySelectorAll('label')].map(text)).toEqual(['Subject (optional)', 'Message']);
    expect(text(shadow(element).querySelector('[part~="submit"]'))).toBe('Send request');
  });

  // ADR-0042: the customer may say what the request is about with the topics of their product, as a cascade of up to three levels; any node may be chosen, none is required.
  describe('the topic', () => {
    const topics = {
      items: [
        { id: ids.a, name: 'Aplicación móvil', parentTopicId: null, depth: 1 },
        { id: ids.b, name: 'Facturación', parentTopicId: null, depth: 1 },
        { id: ids.c, name: 'Inicio de sesión', parentTopicId: ids.a, depth: 2 },
        { id: ids.m1, name: 'Con el correo', parentTopicId: ids.c, depth: 3 },
      ],
    };
    const select = (element: TasukeNewTicket, level: number) => shadow(element).querySelector<HTMLSelectElement>(`[part~="topic-${level}"]`);
    async function choose(element: TasukeNewTicket, level: number, value: string): Promise<void> {
      const control = select(element, level) as HTMLSelectElement;
      control.value = value;
      control.dispatchEvent(new Event('change'));
      await settle(element);
    }

    it('offers the root topics first, optional, and the children of the chosen one beneath, showing the path', async () => {
      stubApi({ 'GET /v1/me/topics': respond.json(topics) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      expect([...(select(element, 1)?.options ?? [])].map((option) => option.text)).toEqual(['Sin tema', 'Aplicación móvil', 'Facturación']);
      expect(select(element, 2)).toBeNull();
      await choose(element, 1, ids.a);
      expect([...(select(element, 2)?.options ?? [])].map((option) => option.text)).toEqual(['Solo «Aplicación móvil»', 'Inicio de sesión']);
      await choose(element, 2, ids.c);
      await choose(element, 3, ids.m1);
      expect(text(shadow(element).querySelector('[part~="topic-path"]'))).toBe('Aplicación móvil › Inicio de sesión › Con el correo');
    });

    it('sends the deepest topic chosen, and none when the customer chose none', async () => {
      const api = stubApi({ 'GET /v1/me/topics': respond.json(topics), 'POST /v1/tickets': respond.json({ id: ids.b, number: 'OBR-1050' }, 201) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await choose(element, 1, ids.a);
      await choose(element, 2, ids.c);
      await fill(element, { message: 'Hola' });
      await submit(element);
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Hola', topicId: ids.c, systemContext });
      expect([...(shadow(element).querySelectorAll('[part~="sent-summary"] dd') ?? [])].map(text)).toEqual(['Aplicación móvil › Inicio de sesión', 'Hola']);
      expect(text(shadow(element).querySelector('[part~="sent-summary"] dt'))).toBe('Tema');
      shadow(element).querySelector<HTMLButtonElement>('[part~="home"]')?.click();
      await settle(element);
      await fill(element, { message: 'Otra' });
      await submit(element);
      expect(api.calls.filter((call) => call.method === 'POST').at(-1)?.body).toEqual({ body: 'Otra', systemContext }); // the form was cleared, the topic too
    });

    it('takes a parent and drops its children when a level above changes', async () => {
      stubApi({ 'GET /v1/me/topics': respond.json(topics) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await choose(element, 1, ids.a);
      await choose(element, 2, ids.c);
      await choose(element, 1, ids.b);
      expect(select(element, 2)).toBeNull();
      expect(text(shadow(element).querySelector('[part~="topic-path"]'))).toBe('Facturación');
    });

    it('shows no topic field when the product has no topics, or they cannot be read: it is optional', async () => {
      stubApi({ 'GET /v1/me/topics': respond.json({ items: [] }) });
      expect(select(await mount<TasukeNewTicket>('tasuke-new-ticket'), 1)).toBeNull();
      document.body.replaceChildren();
      stubApi({ 'GET /v1/me/topics': respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE') });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      expect(select(element, 1)).toBeNull();
      expect(shadow(element).querySelector('[role="alert"]')?.textContent?.trim() ?? '').toBe('');
    });
  });

  // The topic card keeps its place while the topics load, so the form never jumps; it goes only when the product has none.
  describe('while the topics load', () => {
    const topics = { items: [{ id: ids.a, name: 'Facturación', parentTopicId: null, depth: 1 }] };
    const placeholder = (element: TasukeNewTicket) => shadow(element).querySelector('[part~="topic-card"][aria-busy="true"]');

    it('holds the topic card with a placeholder of the field, then shows the topics in its place', async () => {
      const read = held();
      stubApi({ 'GET /v1/me/topics': read.answer });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      expect(placeholder(element)).not.toBeNull();
      expect(text(placeholder(element)?.querySelector('[role="status"]'))).toBe('Cargando…');
      expect(placeholder(element)?.querySelector('.skeleton [class^="bone"]')).not.toBeNull();
      expect(shadow(element).querySelector('select')).toBeNull();
      read.release(respond.json(topics));
      await settle(element);
      expect(placeholder(element)).toBeNull();
      expect(shadow(element).querySelectorAll('[part~="topic-card"] select')).toHaveLength(1);
    });

    it('takes the card away only when the product has no topics', async () => {
      const read = held();
      stubApi({ 'GET /v1/me/topics': read.answer });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      read.release(respond.json({ items: [] }));
      await settle(element);
      expect(shadow(element).querySelector('[part~="topic-card"]')).toBeNull();
    });

    it('reads the topics once per connection: a later form shows them at once and lands focus on them', async () => {
      const api = stubApi({ 'GET /v1/me/topics': respond.json(topics) });
      const getToken = () => 'customer-token';
      await settle(await mountWith(getToken));
      document.body.replaceChildren();
      const again = await mountWith(getToken);
      expect(placeholder(again)).toBeNull();
      again.focus();
      expect(shadow(again).activeElement?.id).toBe('topic-1');
      expect(api.calls.filter((call) => call.path === '/v1/me/topics')).toHaveLength(1);
    });

    it('reads the topics again on a later form when they could not be read', async () => {
      const api = stubApi({ 'GET /v1/me/topics': [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), respond.json(topics)] });
      const getToken = () => 'customer-token';
      const first = await mountWith(getToken);
      await settle(first);
      expect(shadow(first).querySelector('[part~="topic-card"]')).toBeNull(); // optional: a failed read shows no field, as before
      document.body.replaceChildren();
      const again = await mountWith(getToken);
      await settle(again);
      expect(shadow(again).querySelectorAll('[part~="topic-card"] select')).toHaveLength(1);
      expect(api.calls.filter((call) => call.path === '/v1/me/topics')).toHaveLength(2);
    });
  });

  describe('files (ADR-0111 §6)', () => {
    const uploaded = (id: string, filename: string, size: number) => respond.json({ id, filename, contentType: 'application/pdf', size, scanStatus: 'NOT_SCANNED', expiredAt: null }, 201);
    const pdf = (name = 'factura.pdf', size = 2048) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });
    async function choose(element: TasukeNewTicket, ...files: File[]): Promise<void> {
      const input = shadow(element).querySelector<HTMLInputElement>('input[type="file"]');
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      input?.dispatchEvent(new Event('change'));
      await settle(element);
    }
    const rows = (element: TasukeNewTicket) => [...shadow(element).querySelectorAll('[part~="attachment"]')];
    const submitButton = (element: TasukeNewTicket) => shadow(element).querySelector('[part~="submit"]');

    it('offers a labelled «Adjuntar archivos» button with the limits, over a file input that only suggests the allowed types', async () => {
      stubApi({});
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      const attach = shadow(element).querySelector('[part~="attach"]');
      expect(text(attach)).toBe('Adjuntar archivos');
      expect(attach?.tagName).toBe('BUTTON');
      expect(text(shadow(element).getElementById(attach?.getAttribute('aria-describedby') ?? ''))).toBe('Hasta 10 archivos de 10 MB cada uno, 25 MB en total.');
      const input = shadow(element).querySelector<HTMLInputElement>('input[type="file"]');
      expect(input?.multiple).toBe(true);
      expect(input?.getAttribute('accept')).toContain('.pdf');
      expect(input?.getAttribute('accept')).not.toContain('.exe');
    });

    it('uploads each chosen file, lists it as ready, and sends its id with the request', async () => {
      stubXhr();
      const api = stubApi({ 'POST /v1/me/attachments': uploaded(ids.b, 'factura.pdf', 2048), 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1051' }, 201) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await fill(element, { message: 'Adjunto la factura' });
      await choose(element, pdf());
      const [row] = rows(element);
      expect(text(row?.querySelector('[part~="attachment-name"]'))).toBe('factura.pdf');
      expect(row?.querySelector('[part~="attachment-name"] .name-end')).toBeNull(); // a short name is never split
      expect(text(row?.querySelector('[part~="attachment-size"]'))).toBe('2 KB');
      expect(row?.querySelector('[part~="attachment-status"]')?.getAttribute('aria-live')).toBe('polite');
      expect(text(row?.querySelector('[part~="attachment-status"]'))).toBe('Listo');
      expect(row?.querySelector('[part~="attachment-remove"]')?.getAttribute('aria-label')).toBe('Quitar factura.pdf');
      await submit(element);
      expect(api.calls.filter((call) => call.method === 'POST')).toEqual([
        { method: 'POST', path: '/v1/me/attachments', body: { file: 'factura.pdf' } },
        { method: 'POST', path: '/v1/tickets', body: { body: 'Adjunto la factura', attachmentIds: [ids.b], systemContext } },
      ]);
      expect(rows(element)).toEqual([]); // the confirmation shows; a new form starts without files
    });

    it('says of a file the antivirus has not answered about that it is being checked and that they may go on, and sends it (ADR-0194 §3)', async () => {
      stubXhr();
      const api = stubApi({
        'POST /v1/me/attachments': respond.json({ id: ids.b, filename: 'factura.pdf', contentType: 'application/pdf', size: 2048, scanStatus: 'PENDING', expiredAt: null }, 201),
        'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1051' }, 201),
      });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await fill(element, { message: 'Adjunto la factura' });
      await choose(element, pdf());
      expect(text(rows(element)[0]?.querySelector('[part~="attachment-status"]'))).toBe('Estamos revisando este archivo. Puedes continuar.');
      expect(rows(element)[0]?.querySelector('[part~="attachment-error"]')).toBeNull();
      await submit(element);
      expect(api.calls.find((call) => call.path === '/v1/tickets')?.body).toMatchObject({ attachmentIds: [ids.b] });
    });

    it('shows the progress of an upload and keeps «Enviar» disabled until it ends', async () => {
      const xhr = stubXhr({ hold: true });
      const api = stubApi({ 'POST /v1/me/attachments': uploaded(ids.b, 'factura.pdf', 2048), 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1052' }, 201) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await fill(element, { message: 'Adjunto la factura' });
      await choose(element, pdf());
      xhr.pending[0]?.progress(0.4);
      await settle(element);
      const bar = rows(element)[0]?.querySelector('[role="progressbar"]');
      expect(bar?.getAttribute('aria-valuenow')).toBe('40');
      expect(bar?.getAttribute('aria-label')).toBe('Subiendo factura.pdf');
      expect(text(rows(element)[0]?.querySelector('[part~="attachment-status"]'))).toBe('Subiendo…');
      expect(submitButton(element)?.getAttribute('aria-disabled')).toBe('true');
      await submit(element);
      expect(api.calls.some((call) => call.path === '/v1/tickets')).toBe(false);
      expect(text(shadow(element).querySelector('[role="alert"]'))).toBe('Espera a que terminen de subir los archivos, o quita los que no se adjuntaron.');
      await xhr.pending[0]?.release();
      await settle(element);
      expect(submitButton(element)?.getAttribute('aria-disabled')).toBe('false');
    });

    it('refuses at once a file too large, one of another type, and the eleventh, beside the file and without uploading it', async () => {
      stubXhr();
      const api = stubApi({ 'POST /v1/me/attachments': uploaded(ids.b, 'a.pdf', 10) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await choose(element, pdf('enorme.pdf', 10 * 1024 * 1024 + 1), new File(['MZ'], 'programa.exe'));
      const errors = rows(element).map((row) => text(row.querySelector('[part~="attachment-error"]')));
      expect(errors).toEqual(['Este archivo pesa más de 10 MB.', 'No podemos recibir este tipo de archivo.']);
      const [big] = rows(element);
      const errorId = big?.querySelector('[part~="attachment-error"]')?.id ?? '';
      expect(big?.querySelector('[part~="attachment-remove"]')?.getAttribute('aria-describedby')).toBe(errorId);
      expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
      expect(submitButton(element)?.getAttribute('aria-disabled')).toBe('true');
      for (const row of rows(element)) row.querySelector<HTMLButtonElement>('[part~="attachment-remove"]')?.click();
      await settle(element);
      expect(submitButton(element)?.getAttribute('aria-disabled')).toBe('false');
      await choose(element, ...Array.from({ length: 11 }, (_, index) => pdf(`f${index}.pdf`, 10)));
      expect(rows(element).map((row) => text(row.querySelector('[part~="attachment-error"]'))).filter((error) => error !== '')).toEqual(['Puedes adjuntar hasta 10 archivos por mensaje.']);
    });

    it('locks the picker while the request is on its way, so no file is chosen for a message already sent', async () => {
      stubXhr();
      let release: (response: Response) => void = () => undefined;
      stubApi({
        'POST /v1/me/attachments': uploaded(ids.b, 'factura.pdf', 2048),
        'POST /v1/tickets': () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response,
      });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await fill(element, { message: 'Adjunto la factura' });
      await choose(element, pdf());
      await submit(element);
      expect(shadow(element).querySelector('[part~="attach"]')?.getAttribute('aria-disabled')).toBe('true');
      expect(shadow(element).querySelector<HTMLInputElement>('input[type="file"]')?.disabled).toBe(true);
      release(respond.json({ id: ids.a, number: 'OBR-1054' }, 201));
      await settle(element);
    });

    it('says why the API refused an upload beside the file, and leaves a removed file out of the request', async () => {
      stubXhr();
      const api = stubApi({
        'POST /v1/me/attachments': [respond.problem(422, 'TOO_MANY_ATTACHMENTS'), uploaded(ids.c, 'b.pdf', 10)],
        'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1053' }, 201),
      });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
      await fill(element, { message: 'Hola' });
      await choose(element, pdf('a.pdf'));
      expect(text(rows(element)[0]?.querySelector('[part~="attachment-error"]'))).toBe('Tienes muchos archivos sin enviar. Envía tu mensaje o quita algunos.');
      rows(element)[0]?.querySelector<HTMLButtonElement>('[part~="attachment-remove"]')?.click();
      await choose(element, pdf('b.pdf'));
      rows(element)[0]?.querySelector<HTMLButtonElement>('[part~="attachment-remove"]')?.click();
      await settle(element);
      await submit(element);
      expect(api.calls.at(-1)).toEqual({ method: 'POST', path: '/v1/tickets', body: { body: 'Hola', systemContext } });
    });
  });

  // ADR-0116 §6, §7 and §9: a group's widget asks for an alias first, in the administrator's order, then the topics under its level-1 topic, and opens the
  // request with the alias. It never reads the product's topics.
  describe('for a product group', () => {
    const [root1, child, grandchild, root2] = [ids.m1, ids.m2, ids.m3, ids.c];
    const aliases = {
      items: [
        { id: ids.b, label: 'Facturas', topics: [{ id: root2, name: 'Facturación', parentTopicId: null, depth: 1 }] },
        {
          id: ids.a,
          label: 'Obras',
          topics: [
            { id: root1, name: 'Proyectos', parentTopicId: null, depth: 1 },
            { id: child, name: 'Presupuestos', parentTopicId: root1, depth: 2 },
            { id: grandchild, name: 'Exportar', parentTopicId: child, depth: 3 },
          ],
        },
      ],
    };
    const opened = respond.json({ id: ids.a, number: 'OBR-7' }, 201);
    const control = (element: TasukeNewTicket, part: string) => shadow(element).querySelector<HTMLSelectElement>(`[part~="${part}"]`);
    async function choose(element: TasukeNewTicket, part: string, value: string): Promise<void> {
      const select = control(element, part) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await settle(element);
    }
    const group = () => mount<TasukeNewTicket>('tasuke-new-ticket', { 'group-key': 'group-1' });

    it('offers the aliases first, in their order and required, then only the topics under the chosen alias', async () => {
      const api = stubApi({ 'GET /v1/me/aliases': respond.json(aliases) });
      const element = await group();
      expect(api.calls.map((call) => call.path)).toEqual(['/v1/me/aliases']);
      expect(text(shadow(element).querySelector('label[for="alias"]'))).toBe('Tema');
      expect([...(control(element, 'alias')?.options ?? [])].map((option) => option.text)).toEqual(['Elige un tema', 'Facturas', 'Obras']);
      expect(control(element, 'topic-1')).toBeNull();
      await choose(element, 'alias', ids.a);
      expect([...(control(element, 'topic-1')?.options ?? [])].map((option) => option.text)).toEqual(['Solo «Obras»', 'Presupuestos']);
      await choose(element, 'topic-1', child);
      expect([...(control(element, 'topic-2')?.options ?? [])].map((option) => option.text)).toEqual(['Solo «Presupuestos»', 'Exportar']);
      expect(text(shadow(element).querySelector('[part~="topic-path"]'))).toBe('Obras › Presupuestos');
      await choose(element, 'alias', ids.b); // an alias whose topic has no children: the request stays in it
      expect(control(element, 'topic-1')).toBeNull();
      expect(text(shadow(element).querySelector('[part~="topic-path"]'))).toBe('Facturas');
    });

    it('opens the request with the alias and the deepest topic chosen under it, and confirms it with the alias label', async () => {
      const api = stubApi({ 'GET /v1/me/aliases': respond.json(aliases), 'POST /v1/tickets': opened });
      const element = await group();
      await choose(element, 'alias', ids.a);
      await choose(element, 'topic-1', child);
      await fill(element, { message: 'Hola' });
      await submit(element);
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Hola', aliasId: ids.a, topicId: child, systemContext });
      expect(text(shadow(element).querySelector('[part~="sent-summary"] dd'))).toBe('Obras › Presupuestos');
    });

    it('sends the alias alone when no topic under it was chosen', async () => {
      const api = stubApi({ 'GET /v1/me/aliases': respond.json(aliases), 'POST /v1/tickets': opened });
      const element = await group();
      await choose(element, 'alias', ids.b);
      await fill(element, { message: 'Hola' });
      await submit(element);
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Hola', aliasId: ids.b, systemContext });
    });

    it('asks for an alias before sending, and sends nothing', async () => {
      const api = stubApi({ 'GET /v1/me/aliases': respond.json(aliases) });
      const element = await group();
      await fill(element, { message: 'Hola' });
      await submit(element);
      expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
      const alias = control(element, 'alias');
      expect(alias?.getAttribute('aria-invalid')).toBe('true');
      expect(shadow(element).activeElement).toBe(alias);
      expect(text(shadow(element).getElementById('alias-error'))).toBe('Elige el tema de tu consulta.');
    });

    it('holds the alias card with a placeholder while the aliases load, and reads them once per connection', async () => {
      const read = held();
      const api = stubApi({ 'GET /v1/me/aliases': read.answer });
      const getToken = () => 'customer-token';
      const element = await mountWith(getToken, { 'group-key': 'group-1' });
      await settle(element);
      expect(shadow(element).querySelector('[part~="topic-card"][aria-busy="true"]')).not.toBeNull();
      expect(control(element, 'alias')).toBeNull();
      read.release(respond.json(aliases));
      await settle(element);
      expect(shadow(element).querySelector('[aria-busy="true"]')).toBeNull();
      document.body.replaceChildren();
      const again = await mountWith(getToken, { 'group-key': 'group-1' });
      expect([...(control(again, 'alias')?.options ?? [])].map((option) => option.text)).toEqual(['Elige un tema', 'Facturas', 'Obras']);
      expect(api.calls.filter((call) => call.path === '/v1/me/aliases')).toHaveLength(1);
    });

    it('says the aliases could not be read, sends nothing, and offers them again on retry with the text kept', async () => {
      const api = stubApi({ 'GET /v1/me/aliases': [respond.problem(503, 'SERVICE_UNAVAILABLE'), respond.json(aliases)], 'POST /v1/tickets': opened });
      const element = await group();
      await settle(element);
      const failure = shadow(element).querySelector('[part~="aliases-error"]');
      expect(failure?.getAttribute('role')).toBe('alert');
      expect(text(failure?.querySelector('p'))).toBe('No pudimos cargar los temas.');
      expect(control(element, 'alias')).toBeNull();
      const send = shadow(element).querySelector('[part~="submit"]');
      expect(send?.getAttribute('aria-disabled')).toBe('true');
      await fill(element, { subject: 'Acceso', message: 'Hola' });
      await submit(element);
      expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
      const retry = shadow(element).querySelector<HTMLButtonElement>('[part~="aliases-retry"]');
      expect(shadow(element).activeElement).toBe(retry);
      expect(text(retry)).toBe('Reintentar');

      retry?.click();
      await settle(element);
      expect(api.calls.filter((call) => call.path === '/v1/me/aliases')).toHaveLength(2);
      expect(shadow(element).querySelector('[part~="aliases-error"]')).toBeNull();
      expect([...(control(element, 'alias')?.options ?? [])].map((option) => option.text)).toEqual(['Elige un tema', 'Facturas', 'Obras']);
      expect([field(element, 'Asunto').value, field(element, 'Mensaje').value]).toEqual(['Acceso', 'Hola']);
      expect(shadow(element).querySelector('[part~="submit"]')?.getAttribute('aria-disabled')).toBe('false');
      await choose(element, 'alias', ids.b);
      await submit(element);
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ subject: 'Acceso', body: 'Hola', aliasId: ids.b, systemContext });
    });

    it('offers the aliases read with the latest connection, whatever an earlier read answers later', async () => {
      const replies: Array<(response: Response) => void> = [];
      stubApi({ 'GET /v1/me/aliases': () => new Promise<Response>((resolve) => replies.push(resolve)) as unknown as Response });
      const element = await group();
      await settle(element);
      element.setAttribute('group-key', 'group-2'); // a new connection while the first read is still pending
      await settle(element);
      expect(replies).toHaveLength(2);

      replies[1]?.(new Response(JSON.stringify(aliases), { status: 200, headers: { 'content-type': 'application/json' } }));
      await settle(element);
      expect([...(control(element, 'alias')?.options ?? [])].map((option) => option.text)).toEqual(['Elige un tema', 'Facturas', 'Obras']);

      replies[0]?.(new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
      await settle(element);
      expect([...(control(element, 'alias')?.options ?? [])].map((option) => option.text)).toEqual(['Elige un tema', 'Facturas', 'Obras']);
    });

    it('keeps the aliases read with the latest connection when an earlier read fails later', async () => {
      const replies: Array<(response: Response) => void> = [];
      stubApi({ 'GET /v1/me/aliases': () => new Promise<Response>((resolve) => replies.push(resolve)) as unknown as Response });
      const element = await group();
      await settle(element);
      element.setAttribute('group-key', 'group-2'); // a new connection while the first read is still pending
      await settle(element);
      expect(replies).toHaveLength(2);

      replies[1]?.(new Response(JSON.stringify(aliases), { status: 200, headers: { 'content-type': 'application/json' } }));
      await settle(element);
      replies[0]?.(new Response(JSON.stringify({ code: 'SERVICE_UNAVAILABLE' }), { status: 503, headers: { 'content-type': 'application/problem+json' } }));
      await settle(element);
      expect(shadow(element).querySelector('[part~="aliases-error"]')).toBeNull();
      expect([...(control(element, 'alias')?.options ?? [])].map((option) => option.text)).toEqual(['Elige un tema', 'Facturas', 'Obras']);
      expect(shadow(element).querySelector('[part~="submit"]')?.getAttribute('aria-disabled')).toBe('false');
    });

    it('explains an alias that is no longer offered and keeps the text', async () => {
      stubApi({ 'GET /v1/me/aliases': respond.json(aliases), 'POST /v1/tickets': respond.problem(422, 'ALIAS_NOT_AVAILABLE') });
      const element = await group();
      await choose(element, 'alias', ids.b);
      await fill(element, { message: 'Hola' });
      await submit(element);
      expect(text(shadow(element).querySelector('[role="alert"]'))).toBe('Ese tema ya no está disponible. Elige otro.');
      expect(field(element, 'Mensaje').value).toBe('Hola');
    });
  });
});
