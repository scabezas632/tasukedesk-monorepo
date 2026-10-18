import { ticketActivityPageSchema } from '@tasuke/contracts';
import type { TicketActivityEntry } from '@tasuke/contracts';
import type request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CreateTeam } from '../src/products/application/create-team.js';
import { expectOk } from './support/result.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, UNKNOWN, ticketingWorld } from './support/ticketing-world.js';

const REASON = 'Canary reason of the escalation';
const SUMMARY = 'Canary summary of the escalation';

/**
 * The history of a ticket through the real wiring (ADR-0067): the use cases write events, the dispatcher projects them into `ticket_activity`, and
 * `GET /v1/tickets/:id/activity` reads them back newest first with the visibility rules of §4. No answer carries an address or a written text (golden rules 2 and 7).
 */
describe('the history of a ticket through the app (ADR-0067)', () => {
  const w = ticketingWorld();

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const specialists = async (): Promise<string> => (await w.teamIdsOf(w.grace))[0] as string;
  const escalate = async (ticketId: string, teamId: string): Promise<string> =>
    ((await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId, reason: REASON, summary: SUMMARY }).expect(201)).body as { escalationId: string }).escalationId;
  const history = (ticketId: string, who: Record<string, string>, query = ''): request.Test => w.as(w.http.get(`/v1/tickets/${ticketId}/activity${query}`), who);
  const read = async (ticketId: string, who = w.agent(w.ada)): Promise<TicketActivityEntry[]> => {
    const res = await history(ticketId, who).expect(200);
    expectNothingPersonal(res);
    return ticketActivityPageSchema.parse(res.body).items;
  };
  const typesOf = (items: readonly TicketActivityEntry[]) => items.map((item) => item.type);
  /** Golden rules 2 and 7: no address, name, message body nor text of an escalation in an answer. */
  const expectNothingPersonal = (res: request.Response): void => {
    expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_NAME}|4242|8765|${REASON}|${SUMMARY}`));
  };

  it('tells what happened to the ticket, newest first: its own facts, the escalation, and its later steps on every ticket linked to it', async () => {
    const [origin, other] = [await openTicket(), await openTicket()];
    await w.as(w.http.put(`/v1/tickets/${origin}/priority`), w.agent(w.ada)).send({ priority: 'URGENT' }).expect(204);
    const escalationId = await escalate(origin, await specialists());
    await w.as(w.http.post(`/v1/escalations/${escalationId}/tickets`), w.agent(w.ada)).send({ ticketId: other }).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/take`), w.agent(w.grace)).expect(200);
    await w.dispatcher.drain();

    const onOrigin = await read(origin);
    expect(typesOf(onOrigin)).toEqual(['ESCALATION_TAKEN', 'STATUS_CHANGED', 'ESCALATION_OPENED', 'PRIORITY_CHANGED', 'TICKET_OPENED']); // one instant (a fake clock): by event id, the order they were recorded in
    expect(onOrigin[0]).toMatchObject({ type: 'ESCALATION_TAKEN', escalationId, teamId: await specialists(), agentId: w.grace, actor: { type: 'AGENT', id: w.grace } });
    expect(onOrigin.find((item) => item.type === 'PRIORITY_CHANGED')).toMatchObject({ from: 'NORMAL', to: 'URGENT', actor: { type: 'AGENT', id: w.ada } });
    expect(onOrigin.at(-1)).toMatchObject({ type: 'TICKET_OPENED', source: 'WEB', actor: { type: 'CONTACT' } });

    // The linked ticket shows the link and what happened while linked, never the escalation's earlier facts (§3); the link is on it alone (§6).
    const onOther = await read(other);
    expect(typesOf(onOther)).toEqual(['ESCALATION_TAKEN', 'STATUS_CHANGED', 'TICKET_LINKED', 'TICKET_OPENED']);
    expect(onOther.find((item) => item.type === 'TICKET_LINKED')).toMatchObject({ escalationId, teamId: await specialists(), actor: { type: 'AGENT', id: w.ada } });
    expect(onOrigin.some((item) => item.type === 'TICKET_LINKED')).toBe(false);
  });

  it('shows a specialist the facts of the ticket and of the escalations they may read, and nothing of the others (§4)', async () => {
    const origin = await openTicket();
    const technology = expectOk(await w.app.get(CreateTeam).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Tecnología', level: 3 })).teamId;
    const elsewhere = await escalate(origin, await specialists());
    await w.as(w.http.post(`/v1/escalations/${elsewhere}/redirect`), w.agent(w.grace)).send({ teamId: technology, reason: REASON }).expect(200);
    const theirs = await escalate(origin, await specialists());
    await w.dispatcher.drain();

    const asSpecialist = await read(origin, w.agent(w.grace));
    expect(asSpecialist.filter((item) => 'escalationId' in item).map((item) => [item.type, (item as { escalationId: string }).escalationId])).toEqual([['ESCALATION_OPENED', theirs]]);
    expect(typesOf(asSpecialist)).toContain('TICKET_OPENED');
    const asHelpDesk = await read(origin);
    expect(asHelpDesk.filter((item) => 'escalationId' in item).map((item) => item.type)).toEqual(['ESCALATION_OPENED', 'ESCALATION_REDIRECTED', 'ESCALATION_OPENED']);
  });

  it('pages newest first with an opaque cursor that walks the whole history once', async () => {
    const ticketId = await openTicket();
    for (const priority of ['HIGH', 'LOW', 'URGENT', 'NORMAL']) await w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), w.agent(w.ada)).send({ priority }).expect(204);
    await w.dispatcher.drain();
    const all = (await read(ticketId)).map((item) => item.id);
    expect(all).toHaveLength(5);

    const walked: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = `?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`;
      const page = ticketActivityPageSchema.parse((await history(ticketId, w.agent(w.ada), query).expect(200)).body);
      expect(page.items.length).toBeLessThanOrEqual(2);
      walked.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(walked).toEqual(all);
  });

  it('answers a problem to whoever may not read it: 404 for another product, an unknown ticket or a value that is not an id, 401 without an agent, 422 for a bad page', async () => {
    const ticketId = await openTicket();
    await w.dispatcher.drain();

    for (const [res, code] of [
      [await history(ticketId, w.agent(w.bob)).expect(404), 'TICKET_NOT_FOUND'],
      [await history(UNKNOWN, w.agent(w.ada)).expect(404), 'TICKET_NOT_FOUND'],
      [await history('not-an-id', w.agent(w.ada)).expect(404), 'TICKET_NOT_FOUND'],
      [await history(ticketId, w.agent(w.ada), '?cursor=not-a-cursor').expect(422), 'INVALID_TICKET_QUERY'],
      [await history(ticketId, w.agent(w.ada), '?limit=101').expect(422), 'VALIDATION_FAILED'],
      [await history(ticketId, w.agent(w.ada), '?type=STATUS_CHANGED').expect(422), 'VALIDATION_FAILED'],
    ] as const) {
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res)).toMatchObject({ code });
      expectNothingPersonal(res);
    }
    // Agents only (§7): a customer's token and a product's API key are not agents.
    await history(ticketId, await w.customer()).expect(401);
    await history(ticketId, w.service(w.serviceKeyA)).expect(401);
    await w.http.get(`/v1/tickets/${ticketId}/activity`).expect(401);
  });
});
