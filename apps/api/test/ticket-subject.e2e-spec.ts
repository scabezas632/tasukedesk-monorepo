import { describe, expect, it } from 'vitest';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SUBJECT = 'Canary subject about the invoice';

/**
 * The subject and the excerpt of a ticket through the real app (ADR-0039): the creator may send a subject, the ticket keeps an excerpt of its first message, the help desk (the
 * members of the owner team) rewrites or clears the subject, agents read both in the list and in the ticket, and the customer reads neither (golden rules 2 and 7).
 */
describe('tickets through the app: subject and excerpt', () => {
  const w = ticketingWorld();

  const open = async (body: Record<string, unknown> = {}, who?: Headers) => w.as(w.http.post('/v1/tickets'), who ?? (await w.customer())).send({ body: SECRET_BODY, ...body });
  const opened = async (body: Record<string, unknown> = {}): Promise<string> => ((await open(body)).body as { id: string }).id;
  const view = async (ticketId: string, who: Headers = w.agent(w.ada)) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body as Record<string, unknown>;
  const changeSubject = (who: Headers, ticketId: string, body: unknown) => w.as(w.http.put(`/v1/tickets/${ticketId}/subject`), who).send(body as object);
  const listed = async (who: Headers = w.agent(w.ada)) => ((await w.as(w.http.get('/v1/tickets'), who).expect(200)).body as { items: Array<Record<string, unknown>> }).items;

  describe('opening a ticket with a subject', () => {
    it('keeps the subject the customer sent, trimmed, and an excerpt of the request; agents read both in the ticket and in the list', async () => {
      const ticketId = await opened({ subject: `  ${SUBJECT} ` });
      expect(await w.stored(ticketId)).toMatchObject({ pii: { subject: SUBJECT, excerpt: SECRET_BODY } });
      expect(await view(ticketId)).toMatchObject({ subject: SUBJECT, excerpt: SECRET_BODY });
      expect(await listed()).toMatchObject([{ id: ticketId, subject: SUBJECT, excerpt: SECRET_BODY }]);
    });

    // `excerptOf` can be empty (a first message of control characters only, which the API accepts as text; or one grapheme that does not fit the window): that is a valid excerpt to store, and the ticket keeps saving.
    it.each([['only control characters', '\u0007\u0001 \u0007'], ['one grapheme longer than the window', `\u{1F468}${'\u200D\u{1F469}'.repeat(60)}`]])('opens a ticket whose first message is %s and goes on saving it: excerpt stored as the empty string', async (_, body) => {
      const ticketId = await opened({ body });
      expect(await w.stored(ticketId)).toMatchObject({ pii: { subject: null, excerpt: '' } });
      await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
      expect(await view(ticketId)).toMatchObject({ excerpt: '', assigneeId: w.ada });
    });

    it('opens a ticket without a subject when none is sent: subject null, excerpt from the request', async () => {
      const ticketId = await opened();
      expect(await view(ticketId)).toMatchObject({ subject: null, excerpt: SECRET_BODY });
    });

    it('takes the subject of a product backend with its API key, too', async () => {
      const res = await open({ subject: SUBJECT, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }, w.service(w.serviceKeyA));
      expect(res.status).toBe(201);
      expect(await view((res.body as { id: string }).id)).toMatchObject({ subject: SUBJECT });
    });

    it('cuts the excerpt at 140 characters with the blanks collapsed, and keeps the whole message in the message', async () => {
      const ticketId = await opened({ body: `Hello\n\n   there ${'x'.repeat(300)}` });
      const read = await view(ticketId);
      expect(read['excerpt']).toBe(`Hello there ${'x'.repeat(128)}`);
      expect((read['messages'] as Array<{ body: string }>)[0]?.body).toBe(`Hello\n\n   there ${'x'.repeat(300)}`);
    });

    it.each([
      ['an empty subject', ''],
      ['a subject over 200 characters', 'x'.repeat(201)],
      ['a null subject', null],
    ])('refuses %s with a 422 and opens nothing', async (_, subject) => {
      const res = await open({ subject });
      expect(res.status).toBe(422);
      expect(await w.count('tickets')).toBe(0);
    });

    it('refuses a subject with a line break as invalid ticket data naming only the field, without repeating it', async () => {
      const res = await open({ subject: 'a\nb leaked' });
      expect(res.status).toBe(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_TICKET_DATA' });
      expect(JSON.stringify(res.body)).not.toContain('leaked');
      expect(await w.count('tickets')).toBe(0);
    });
  });

  // ADR-0043: the customer reads the subject in their own words (the original, else the excerpt) and the category of the status; never the rewrite (golden rule 2).
  describe('what the customer reads (ADR-0043, golden rule 2)', () => {
    it('is the subject they opened the ticket with and the category of its status, whoever rewrote the subject', async () => {
      const ticketId = await opened({ subject: SUBJECT });
      await changeSubject(w.agent(w.ada), ticketId, { subject: 'Rewritten by the help desk' }).expect(204);
      const customerView = await view(ticketId, await w.customer());
      expect(Object.keys(customerView).sort()).toEqual(['createdAt', 'customFields', 'editableCustomFields', 'id', 'messages', 'number', 'statusCategory', 'subject', 'viewer']); // ADR-0118 §10: customFields and editableCustomFields
      expect(customerView).toMatchObject({ subject: SUBJECT, statusCategory: 'NEW' });
      const mine = (await w.as(w.http.get('/v1/me/tickets'), await w.customer()).expect(200)).body as { items: Array<Record<string, unknown>> };
      expect(mine.items.find((item) => item['id'] === ticketId)).toEqual({ id: ticketId, number: expect.any(String), createdAt: expect.any(String), origin: null, subject: SUBJECT, statusCategory: 'NEW' });
      expect(JSON.stringify([customerView, mine])).not.toMatch(/excerpt|originalSubject|rewritten/i);
    });

    it('is the excerpt of their first message when they opened the ticket without a subject, even after the help desk wrote one', async () => {
      const ticketId = await opened({});
      await changeSubject(w.agent(w.ada), ticketId, { subject: 'Rewritten by the help desk' }).expect(204);
      expect(await view(ticketId, await w.customer())).toMatchObject({ subject: SECRET_BODY });
    });

    it('lets the agent read the original subject beside the working one, so the panel can say what the customer sees', async () => {
      const ticketId = await opened({ subject: SUBJECT });
      await changeSubject(w.agent(w.ada), ticketId, { subject: 'Rewritten by the help desk' }).expect(204);
      expect(await view(ticketId)).toMatchObject({ subject: 'Rewritten by the help desk', originalSubject: SUBJECT });
      expect(await w.stored(ticketId)).toMatchObject({ pii: { subject: 'Rewritten by the help desk', originalSubject: SUBJECT } });
    });
  });

  describe('rewriting the subject (PUT /v1/tickets/:id/subject)', () => {
    it('lets a member of the owner team rewrite and clear it: 204, and the agent reads the new value', async () => {
      const ticketId = await opened({ subject: SUBJECT });
      await changeSubject(w.agent(w.ada), ticketId, { subject: '  Cobro doble ' }).expect(204);
      expect(await view(ticketId)).toMatchObject({ subject: 'Cobro doble' });
      await changeSubject(w.agent(w.ada), ticketId, { subject: null }).expect(204);
      expect(await view(ticketId)).toMatchObject({ subject: null, excerpt: SECRET_BODY });
    });

    it('records ticket-subject-changed and the audit trail keeps ids only: never a word of either subject', async () => {
      const ticketId = await opened({ subject: SUBJECT });
      await changeSubject(w.agent(w.ada), ticketId, { subject: 'Another canary subject' }).expect(204);
      await changeSubject(w.agent(w.ada), ticketId, { subject: 'Another canary subject' }).expect(204); // the same one: nothing more
      await w.dispatcher.drain();
      const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-subject-changed');
      expect(trail.map((e) => [e.facts, e.actor])).toEqual([[{ ticketId, productId: w.productA }, { type: 'AGENT', id: w.ada }]]);
      const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
      for (const secret of [SUBJECT, 'Another canary subject', SECRET_BODY, SECRET_EMAIL, SECRET_NAME]) expect(everything, secret).not.toContain(secret);
    });

    it('refuses a supervisor outside the owner team (403 SUBJECT_CHANGE_NOT_ALLOWED), who sees the ticket but does not write its subject', async () => {
      const ticketId = await opened({ subject: SUBJECT });
      expect(w.problem(await changeSubject(w.agent(w.sam), ticketId, { subject: 'x' }).expect(403)).code).toBe('SUBJECT_CHANGE_NOT_ALLOWED');
      expect(await view(ticketId)).toMatchObject({ subject: SUBJECT });
    });

    it('answers 404 to whoever does not see the ticket, 401 to a customer or an API key, and 422 to a subject that cannot be one', async () => {
      const ticketId = await opened({ subject: SUBJECT });
      await changeSubject(w.agent(w.bob), ticketId, { subject: 'x' }).expect(404);
      await changeSubject(await w.customer(), ticketId, { subject: 'x' }).expect(401);
      await changeSubject(w.service(w.serviceKeyA), ticketId, { subject: 'x' }).expect(401);
      for (const body of [{}, { subject: '' }, { subject: 'x'.repeat(201) }, { subject: 'x', statusId: ticketId }]) await changeSubject(w.agent(w.ada), ticketId, body).expect(422);
      expect(w.problem(await changeSubject(w.agent(w.ada), ticketId, { subject: 'a\nb' }).expect(422)).code).toBe('INVALID_TICKET_DATA');
      expect(await view(ticketId)).toMatchObject({ subject: SUBJECT });
    });
  });

  it('keeps an excerpt for a ticket split out of a message, and none of the subject of the original', async () => {
    const ticketId = await opened({ subject: SUBJECT });
    const second = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Another problem entirely' }).expect(201)).body as { id: string }).id;
    const made = (await w.as(w.http.post(`/v1/tickets/${ticketId}/messages/${second}/split`), w.agent(w.ada)).expect(201)).body as { id: string };
    expect(await view(made.id)).toMatchObject({ subject: null, excerpt: 'Another problem entirely' });
  });
});
