import { beforeEach, describe, expect, it } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

/** SP-17: personal notices of agents, from ticketing's events through the dispatcher to the panel's bell. */
describe('personal notifications through the app', () => {
  const w = ticketingWorld();

  beforeEach(async () => {
    await w.connection.collection('agent_notifications').deleteMany({});
  });

  const open = async (): Promise<string> =>
    ((await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201)).body as { id: string }).id;
  const assign = (ticketId: string, who: string, to: string) => w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(who)).send({ agentId: to }).expect(200);
  const stored = () => w.connection.collection('agent_notifications').find({}).toArray();

  it('records one notice for the agent a supervisor assigned a ticket to, and none when an agent takes one, keeping no personal data', async () => {
    const given = await open();
    const taken = await open();
    await assign(given, w.sam, w.ada);
    await assign(taken, w.ada, w.ada);
    await w.dispatcher.drain();
    await w.dispatcher.drain(); // a second pass delivers nothing new: the inbox already holds the event
    const notices = await stored();
    expect(notices.map((doc) => [fromBinary(doc['recipientId'] as never), doc['kind'] as unknown, fromBinary(doc['ticketId'] as never)])).toEqual([[w.ada, 'TICKET_ASSIGNED', given]]);
    expect(notices[0]).toMatchObject({ ticketNumber: expect.stringMatching(/^AAA-\d+$/) as unknown, readAt: null, productId: toBinary(w.productA) });
    const everything = JSON.stringify(notices);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY]) expect(everything, secret).not.toContain(secret);
  });

  it('records a notice for the assignee when the customer writes on the ticket', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await assign(ticketId, w.ada, w.ada);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Still broken' }).expect(201);
    await w.dispatcher.drain();
    expect((await stored()).map((doc) => [fromBinary(doc['recipientId'] as never), doc['kind'] as unknown])).toEqual([[w.ada, 'CUSTOMER_MESSAGE']]);
  });
});
