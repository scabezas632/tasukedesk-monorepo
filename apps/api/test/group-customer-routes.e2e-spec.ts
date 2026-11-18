import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

/**
 * ADR-0116 §9: a customer of a product group's widget authenticates (the group's token and `group-key`) before its routes are built: opening a ticket through an alias,
 * «Mis consultas» of the group and what `GET /v1/me` tells it come later. Until then every customer route answers it explicitly, and never as a customer of a product:
 * nothing is opened, listed, shown or uploaded for it.
 */
describe('the customer routes for a customer of a product group, before they are built (ADR-0116 §9)', () => {
  const w = ticketingWorld();

  it('opens no ticket and lists none: 403', async () => {
    const group = await w.group();
    const opened = await w.as(w.http.post('/v1/tickets'), await w.groupCustomer(group)).send({ body: SECRET_BODY }).expect(403);
    expect(w.problem(opened)).toMatchObject({ code: 'OPEN_TICKET_NOT_ALLOWED' });
    const listed = await w.as(w.http.get('/v1/me/tickets'), await w.groupCustomer(group)).expect(403);
    expect(w.problem(listed)).toMatchObject({ code: 'TICKET_LIST_NOT_ALLOWED' });
    expect(await w.count('tickets')).toBe(0);
  });

  it('sees no ticket, not even one of the same contact opened through a product\'s widget: 404', async () => {
    const opened = await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201);
    const ticketId = (opened.body as { id: string }).id;
    const group = await w.group();
    await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.groupCustomer(group)).expect(404);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.groupCustomer(group)).send({ body: SECRET_BODY }).expect(404);
  });

  it('uploads no file: 403', async () => {
    const group = await w.group();
    const res = await w.as(w.http.post('/v1/me/attachments'), await w.groupCustomer(group)).attach('file', Buffer.from('hello'), { filename: 'hello.txt', contentType: 'text/plain' }).expect(403);
    expect(w.problem(res)).toMatchObject({ code: 'ATTACHMENT_UPLOAD_NOT_ALLOWED' });
  });

  // The 401 comes from the group branch, after the customer guard authenticated the group's customer (their contact now holds the group identity): not from the agent
  // guard, and not from a customer authentication that failed (whose code is CUSTOMER_AUTHENTICATION_FAILED).
  it('is never taken for an agent on the routes agents share: GET /v1/me authenticates the group customer, then answers the generic 401', async () => {
    const group = await w.group();
    const res = await w.as(w.http.get('/v1/me'), await w.groupCustomer(group)).expect(401);
    expect(w.problem(res)).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(await w.count('contacts', { 'groupIdentities.groupId': toBinary(group) })).toBe(1);
  });
});
