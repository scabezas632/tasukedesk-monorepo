// @vitest-environment node
import { createClient, TasukeApiError } from '@tasuke/sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WidgetApi } from '../../src/api/widget-api.ts';
import { startDevServer } from '../dev-server.ts';
import { DEFAULT_APPEARANCE } from '../fake-api.ts';
import type { DevServer } from '../dev-server.ts';

let server: DevServer;
const tokenFor = async (customer: string): Promise<string> =>
  ((await (await fetch(`${server.url}/demo/token?customer=${customer}`)).json()) as { token: string }).token;
const apiAs = (customer: string, productKey = server.productKey) =>
  new WidgetApi({ apiUrl: server.url, productKey, getToken: () => tokenFor(customer) });
const control = (path: string, body: unknown = {}) =>
  fetch(`${server.url}/__fake${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeAll(async () => {
  server = await startDevServer({ port: 0, api: { kind: 'fake' } });
});
afterAll(() => server.close());
beforeEach(async () => {
  await control('/reset');
});

describe('the development server', () => {
  it('serves the demo host page', async () => {
    const page = await fetch(`${server.url}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Producto anfitrión ficticio');
  });

  it('never serves a file outside its folders', async () => {
    expect((await fetch(`${server.url}/dist/..%2fpackage.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/demo/%2e%2e/package.json`)).status).toBe(404);
  });
});

describe('the fake customer API', () => {
  it('answers the appearance of its product without a token, with an ETag that revalidates, and a 404 for another product', async () => {
    const client = (productKey: string) => createClient({ baseUrl: server.url, productKey, auth: { type: 'bearer', getToken: () => Promise.reject(new Error('no token')) } });
    const first = await client(server.productKey).widgetAppearanceLoad();
    expect(first).toMatchObject({ status: 'modified', appearance: DEFAULT_APPEARANCE });
    const etag = first.etag ?? '';
    expect(etag).toMatch(/^".+"$/);
    expect(await client(server.productKey).widgetAppearanceLoad({ etag })).toEqual({ status: 'not-modified', etag });
    expect(DEFAULT_APPEARANCE.colors.light.edge).toBe('#868991'); // the theme's color-mix(ink 51%, surface)
    await expect(client('another-product').widgetAppearanceLoad()).rejects.toMatchObject({ status: 404, code: 'PRODUCT_NOT_FOUND' });
  });

  it('opens a ticket and lists it for its customer only', async () => {
    const ana = apiAs('ana');
    const opened = await ana.openTicket({ body: 'No puedo subir el libro de obra', subject: 'Libro de obra' });
    expect(opened.number).toMatch(/^[A-Z]{2,5}-\d+$/);
    expect((await ana.listMyTickets()).items.map((item) => item.id)).toEqual([opened.id]);
    expect((await apiAs('bruno').listMyTickets()).items).toEqual([]);
  });

  it('pages the list with an opaque cursor', async () => {
    const ana = apiAs('ana');
    for (let i = 0; i < 23; i += 1) await ana.openTicket({ body: `Consulta ${i}` });
    const first = await ana.listMyTickets();
    expect(first.items).toHaveLength(20);
    expect(first.nextCursor).not.toBeNull();
    const second = await ana.listMyTickets(first.nextCursor ?? undefined);
    expect(second.items).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
  });

  it('shows the customer only public messages, authored by the customer or by Support', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    await control(`/tickets/${id}/support-reply`, { body: 'Nota interna: revisar logs', internal: true });
    await control(`/tickets/${id}/support-reply`, { body: '¿Qué versión tienes?' });
    const view = await ana.getTicket(id);
    expect(view.messages.map((message) => [message.author, message.body])).toEqual([
      ['CUSTOMER', 'Hola'],
      ['SUPPORT', '¿Qué versión tienes?'],
    ]);
  });

  it('answers 404 for a ticket of another customer', async () => {
    const { id } = await apiAs('ana').openTicket({ body: 'Hola' });
    await expect(apiAs('bruno').getTicket(id)).rejects.toMatchObject({ status: 404, code: 'TICKET_NOT_FOUND' });
  });

  it('opens a follow-up when the customer writes on a closed ticket, and reuses it for the next message', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    await control(`/tickets/${id}/category`, { category: 'CLOSED' });
    const first = await ana.reply(id, 'Sigue sin andar');
    expect(first.ticketId).not.toBe(id);
    expect((await ana.reply(id, 'Y otra cosa')).ticketId).toBe(first.ticketId);
    expect((await ana.getTicket(first.ticketId)).messages.map((message) => message.body)).toEqual(['Sigue sin andar', 'Y otra cosa']);
  });

  // ADR-0107 point 15: like the API, a SOLVED ticket says when it was solved, and a reply that reopens it drops the date.
  it('dates a solved ticket in its view and in the list, and drops the date when the customer reopens it', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    expect(await ana.getTicket(id)).not.toHaveProperty('solvedAt');
    await control(`/tickets/${id}/category`, { category: 'SOLVED' });
    const { solvedAt } = await ana.getTicket(id);
    expect(Number.isNaN(Date.parse(solvedAt ?? ''))).toBe(false);
    expect((await ana.listMyTickets()).items.find((item) => item.id === id)).toMatchObject({ solvedAt });
    await ana.reply(id, 'Volvió a pasar');
    expect(await ana.getTicket(id)).toMatchObject({ statusCategory: 'OPEN' });
    expect(await ana.getTicket(id)).not.toHaveProperty('solvedAt');
  });

  it('refuses a message on a discarded ticket without revealing why', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    await control(`/tickets/${id}/category`, { category: 'DISCARDED' });
    await expect(ana.reply(id, 'Hola?')).rejects.toMatchObject({ status: 409, code: 'CONVERSATION_CLOSED' });
  });

  it('refuses an invalid subject with the field and never the value', async () => {
    const error: unknown = await apiAs('ana').openTicket({ body: 'Hola', subject: 'a'.repeat(201) }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TasukeApiError);
    expect(error).toMatchObject({ status: 422, code: 'VALIDATION_FAILED', errors: [{ pointer: '#/subject' }] });
    expect(JSON.stringify(error)).not.toContain('aaaa');
  });

  it('refuses a token for another product', async () => {
    await expect(apiAs('ana', 'another-product').listMyTickets()).rejects.toMatchObject({ status: 401, code: 'CUSTOMER_AUTHENTICATION_FAILED' });
  });

  it('refuses tokens issued before a revocation, so the widget must ask the host again', async () => {
    let calls = 0;
    const api = new WidgetApi({ apiUrl: server.url, productKey: server.productKey, getToken: () => ((calls += 1), tokenFor('ana')) });
    await api.listMyTickets();
    await control('/revoke-tokens');
    await expect(api.listMyTickets()).resolves.toMatchObject({ items: [] });
    expect(calls).toBe(2);
  });
});
