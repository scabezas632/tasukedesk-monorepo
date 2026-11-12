import { afterEach, describe, expect, it, vi } from 'vitest';
import '../new-ticket.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { ids, mount, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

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
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([{ method: 'POST', path: '/v1/tickets', body: { subject: 'No puedo entrar', body: 'Me dice «Usuario no encontrado».' } }]);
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
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Hola' });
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
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ body: 'Hola', topicId: ids.c });
      expect([...(shadow(element).querySelectorAll('[part~="sent-summary"] dd') ?? [])].map(text)).toEqual(['Aplicación móvil › Inicio de sesión', 'Hola']);
      expect(text(shadow(element).querySelector('[part~="sent-summary"] dt'))).toBe('Tema');
      shadow(element).querySelector<HTMLButtonElement>('[part~="home"]')?.click();
      await settle(element);
      await fill(element, { message: 'Otra' });
      await submit(element);
      expect(api.calls.filter((call) => call.method === 'POST').at(-1)?.body).toEqual({ body: 'Otra' }); // the form was cleared, the topic too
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
});
