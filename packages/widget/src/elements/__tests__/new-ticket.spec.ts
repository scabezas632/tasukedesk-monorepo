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

  it('opens the request, tells the host its id and number only, and clears the form', async () => {
    const api = stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const events = recordEvents('tasuke:ticket-created');
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: '  No puedo entrar  ', message: '  Me dice «Usuario no encontrado».  ' });
    await submit(element);
    expect(api.calls).toEqual([{ method: 'POST', path: '/v1/tickets', body: { subject: 'No puedo entrar', body: 'Me dice «Usuario no encontrado».' } }]);
    expect(events).toEqual([{ type: 'tasuke:ticket-created', detail: { ticketId: ids.a, number: 'OBR-1050' } }]);
    expect(text(shadow(element).querySelector('[role="status"]'))).toBe('Enviamos tu consulta OBR-1050.');
    expect(field(element, 'Asunto').value).toBe('');
    expect(field(element, 'Mensaje').value).toBe('');
  });

  it('sends no subject when the customer left it blank', async () => {
    const api = stubApi({ 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: '   ', message: 'Hola' });
    await submit(element);
    expect(api.calls[0]?.body).toEqual({ body: 'Hola' });
  });

  it('asks for the message before sending, and sends nothing', async () => {
    const api = stubApi({});
    const events = recordEvents('tasuke:ticket-created');
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await fill(element, { subject: 'Algo', message: '  ' });
    await submit(element);
    expect(api.calls).toEqual([]);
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
    expect(api.calls).toHaveLength(1);
  });

  it('reads in English with lang="en"', async () => {
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { lang: 'en' });
    expect([...shadow(element).querySelectorAll('label')].map(text)).toEqual(['Subject (optional)', 'Message']);
    expect(text(shadow(element).querySelector('[part~="submit"]'))).toBe('Send request');
  });
});
