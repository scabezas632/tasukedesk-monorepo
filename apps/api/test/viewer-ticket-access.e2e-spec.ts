import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NOTE } from './support/ticketing-world.js';

/**
 * ADR-0121 through the real app: a VIEWER («Lector») of the product reads its tickets, internal notes included, marked read-only for the panel, and every
 * write is refused by the use case with the action's own code, whatever the panel shows. The customer's address never reaches it.
 */
describe('a VIEWER of the product on a ticket: GET /v1/tickets/:id and its writes', () => {
  const world = configurationWorld();
  const { w } = world;

  const aTicket = async (): Promise<string> => {
    const opened = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ subject: 'The invoice', body: SECRET_BODY }).expect(201)).body as { id: string };
    await w.as(w.http.post(`/v1/tickets/${opened.id}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    return opened.id;
  };

  it('reads the ticket with its internal note, marked readOnlyAccess next to productAccess, and never the customer\'s address', async () => {
    const ticketId = await aTicket();
    const viewer = await world.agentWith(w.productA, 'VIEWER');

    const view = await w.as(w.http.get(`/v1/tickets/${ticketId}`), viewer.headers).expect(200);

    expect(view.body).toMatchObject({ id: ticketId, viewer: 'AGENT', productAccess: true, readOnlyAccess: true });
    expect(view.body).not.toHaveProperty('assigneeAccess');
    expect(JSON.stringify(view.body)).toContain(SECRET_NOTE);
    expect(JSON.stringify(view.body)).not.toContain(SECRET_EMAIL);
    // No other reader carries the mark.
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).not.toHaveProperty('readOnlyAccess');
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.grace)).expect(200)).body).not.toHaveProperty('readOnlyAccess');
  });

  it('refuses a note, taking the ticket and changing its priority, and changes nothing', async () => {
    const ticketId = await aTicket();
    const viewer = await world.agentWith(w.productA, 'VIEWER');
    const before = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { version: number; assigneeId: string | null; priority: string };
    const outbox = await w.count('outbox');

    const note = await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), viewer.headers).send({ body: 'A viewer writes nothing' });
    // ADR-0121 §3: refused as the same action is refused today to a reader who does not work the ticket (ADR-0063 §5): a product agent of another team.
    const productAgentNote = await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.grace)).send({ body: 'Not my team' });
    const take = await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), viewer.headers).send({ agentId: viewer.id });
    const priority = await w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), viewer.headers).send({ priority: 'URGENT' });

    expect([note.status, note.body]).toEqual([productAgentNote.status, productAgentNote.body]);
    expect((note.body as { code: string }).code).toBe('TICKET_NOT_FOUND'); // a note asks to work the ticket: as for anybody who only reads it
    expect([take.status, (take.body as { code: string }).code]).toEqual([403, 'ASSIGNMENT_NOT_ALLOWED']);
    expect([priority.status, (priority.body as { code: string }).code]).toEqual([403, 'PRIORITY_CHANGE_NOT_ALLOWED']);
    const after = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as typeof before;
    expect({ version: after.version, assigneeId: after.assigneeId, priority: after.priority }).toEqual({ version: before.version, assigneeId: before.assigneeId, priority: before.priority });
    expect(await w.count('outbox')).toBe(outbox);
  });
});
